package pk.edu.imdad.model;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

class ContractModelTest {

    private static final String SAMPLE_EVENT = """
            {
              "runId":"demo1","eventId":"e1","type":"facts","caseId":"C1","revision":1,
              "data":{
                "tags":["crash"],
                "hazards":{"injury":"reported","fire":"unknown","trapped":"unknown"},
                "affected":1,"placeText":"مری روڈ",
                "evidenceFields":["tags.crash","hazards.injury","affected","place_text"],
                "flags":[]
              }
            }
            """;

    @Test
    void parsesPart1SampleEventAndIgnoresKeyOrderInCanonicalHash() {
        EventEnvelope env1 = StrictJson.parseEvent(SAMPLE_EVENT);
        assertEquals("demo1", env1.runId());
        assertEquals("e1", env1.eventId());
        assertEquals(EventType.FACTS, env1.type());
        assertEquals("C1", env1.caseId());
        assertEquals(1L, env1.revision());

        String reordered = """
                {
                  "data":{
                    "flags":[],
                    "evidenceFields":["place_text","affected","hazards.injury","tags.crash"],
                    "placeText":"مری روڈ",
                    "affected":1,
                    "hazards":{"trapped":"unknown","fire":"unknown","injury":"reported"},
                    "tags":["crash"]
                  },
                  "revision":1,"caseId":"C1","type":"facts","eventId":"e1","runId":"demo1"
                }
                """;
        EventEnvelope env2 = StrictJson.parseEvent(reordered);
        assertEquals(env1.canonicalPayloadHash(), env2.canonicalPayloadHash());
    }

    @Test
    void rejectsInvalidCountsAndScalarCoercion() {
        String[] badPayloads = {
                SAMPLE_EVENT.replace("\"affected\":1", "\"affected\":-1"),
                SAMPLE_EVENT.replace("\"affected\":1", "\"affected\":1000001"),
                SAMPLE_EVENT.replace("\"affected\":1", "\"affected\":true"),
                SAMPLE_EVENT.replace("\"affected\":1", "\"affected\":\"1\""),
                SAMPLE_EVENT.replace("\"affected\":1", "\"affected\":1.5")
        };
        for (String bad : badPayloads) {
            assertThrows(DomainException.class, () -> StrictJson.parseEvent(bad));
        }
    }

    @Test
    void rejectsDuplicateJsonKeysUnknownFieldsAndBadIds() {
        String duplicateKey = """
                {"runId":"demo1","runId":"demo1","eventId":"e1","type":"tick","data":{"seconds":10}}
                """;
        assertThrows(DomainException.class, () -> StrictJson.parseEvent(duplicateKey));

        String unknownField = """
                {"runId":"demo1","eventId":"e1","type":"tick","extra":1,"data":{"seconds":10}}
                """;
        assertThrows(DomainException.class, () -> StrictJson.parseEvent(unknownField));

        String badId = """
                {"runId":"bad id!","eventId":"e1","type":"tick","data":{"seconds":10}}
                """;
        assertThrows(DomainException.class, () -> StrictJson.parseEvent(badId));
    }

    @Test
    void rejectsInvalidEnvelopeFieldCombinations() {
        String tickWithCase = """
                {"runId":"demo1","eventId":"e1","type":"tick","caseId":"C1","data":{"seconds":10}}
                """;
        assertThrows(DomainException.class, () -> StrictJson.parseEvent(tickWithCase));

        String pinWithoutCase = """
                {"runId":"demo1","eventId":"e1","type":"pin","data":{"zoneId":"RWP","lon":73.06,"lat":33.61,"confirmed":true}}
                """;
        assertThrows(DomainException.class, () -> StrictJson.parseEvent(pinWithoutCase));

        String pinWithRevision = """
                {"runId":"demo1","eventId":"e1","type":"pin","caseId":"C1","revision":1,"data":{"zoneId":"RWP","lon":73.06,"lat":33.61,"confirmed":true}}
                """;
        assertThrows(DomainException.class, () -> StrictJson.parseEvent(pinWithRevision));

        String factsWithoutRevision = """
                {
                  "runId":"demo1","eventId":"e1","type":"facts","caseId":"C1",
                  "data":{"tags":[],"hazards":{"injury":"unknown","fire":"unknown","trapped":"unknown"},"affected":null,"placeText":null,"evidenceFields":[],"flags":[]}
                }
                """;
        assertThrows(DomainException.class, () -> StrictJson.parseEvent(factsWithoutRevision));
    }

    @Test
    void enforcesFactsCrossFieldConsistencyAndDerivedFireException() {
        Map<Hazard, HazardStatus> allUnknown = Map.of(
                Hazard.INJURY, HazardStatus.UNKNOWN,
                Hazard.FIRE, HazardStatus.UNKNOWN,
                Hazard.TRAPPED, HazardStatus.UNKNOWN
        );

        // Derived fire tag is valid when hazards.fire == reported and hazards.fire evidence exists
        Facts derivedFire = new Facts(
                Set.of(Tag.FIRE),
                Map.of(Hazard.INJURY, HazardStatus.UNKNOWN, Hazard.FIRE, HazardStatus.REPORTED, Hazard.TRAPPED, HazardStatus.UNKNOWN),
                null,
                null,
                Set.of("hazards.fire"),
                Set.of()
        );
        assertTrue(derivedFire.tags().contains(Tag.FIRE));

        // Reported hazard without evidence must fail
        assertThrows(DomainException.class, () -> new Facts(
                Set.of(),
                Map.of(Hazard.INJURY, HazardStatus.REPORTED, Hazard.FIRE, HazardStatus.UNKNOWN, Hazard.TRAPPED, HazardStatus.UNKNOWN),
                null, null, Set.of(), Set.of()
        ));

        // Denied fire with fire tag present must fail
        assertThrows(DomainException.class, () -> new Facts(
                Set.of(Tag.FIRE),
                Map.of(Hazard.INJURY, HazardStatus.UNKNOWN, Hazard.FIRE, HazardStatus.DENIED, Hazard.TRAPPED, HazardStatus.UNKNOWN),
                null, null, Set.of("tags.fire", "hazards.fire"), Set.of()
        ));

        // Suppression flag requires tags.fire evidence and denied fire
        assertThrows(DomainException.class, () -> new Facts(
                Set.of(),
                allUnknown,
                null, null, Set.of("tags.fire"), Set.of(Flag.FIRE_TAG_SUPPRESSED)
        ));

        // Explicit flag without action evidence must fail
        assertThrows(DomainException.class, () -> new Facts(
                Set.of(),
                allUnknown,
                null, null, Set.of(), Set.of(Flag.EXPLICIT_REFERRAL)
        ));
    }

    @Test
    void parsesAllContractEventExamples() throws Exception {
        Path examplesDir = Path.of("contracts", "examples");
        String[] eventFiles = {
                "event-facts.json", "event-pin.json", "event-availability.json",
                "event-tick.json", "event-approve.json", "event-close.json", "event-retry.json"
        };
        for (String name : eventFiles) {
            String raw = Files.readString(examplesDir.resolve(name));
            EventEnvelope env = StrictJson.parseEvent(raw);
            assertNotEquals("", env.canonicalPayloadHash());
        }
    }
}
