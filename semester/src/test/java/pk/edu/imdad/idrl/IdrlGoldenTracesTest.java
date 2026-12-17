package pk.edu.imdad.idrl;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import pk.edu.imdad.model.Action;
import pk.edu.imdad.model.Capability;
import pk.edu.imdad.model.Compilation;
import pk.edu.imdad.model.CompiledPolicy;
import pk.edu.imdad.model.Decision;
import pk.edu.imdad.model.Facts;
import pk.edu.imdad.model.Flag;
import pk.edu.imdad.model.Hazard;
import pk.edu.imdad.model.HazardStatus;
import pk.edu.imdad.model.Tag;
import pk.edu.imdad.model.Urgency;

class IdrlGoldenTracesTest {

    private static CompiledPolicy policy10;
    private static CompiledPolicy policy11;
    private final IdrlEvaluator evaluator = new IdrlEvaluator();

    @BeforeAll
    static void loadPolicies() throws Exception {
        IdrlCompiler compiler = new IdrlCompiler();
        String s10 = Files.readString(Path.of("src/test/resources/assignment2.idrl"), StandardCharsets.UTF_8);
        String s11 = Files.readString(Path.of("src/main/resources/policies/default.idrl"), StandardCharsets.UTF_8);
        policy10 = assertInstanceOf(Compilation.Success.class, compiler.compile(s10)).policy();
        policy11 = assertInstanceOf(Compilation.Success.class, compiler.compile(s11)).policy();
    }

    private static Map<Hazard, HazardStatus> h(HazardStatus injury, HazardStatus fire, HazardStatus trapped) {
        return Map.of(Hazard.INJURY, injury, Hazard.FIRE, fire, Hazard.TRAPPED, trapped);
    }

    @Test
    void goldenCase1MurreeRoad() {
        Facts f = new Facts(
                Set.of(Tag.CRASH),
                h(HazardStatus.REPORTED, HazardStatus.UNKNOWN, HazardStatus.UNKNOWN),
                1, "مری روڈ",
                Set.of("tags.crash", "hazards.injury", "affected", "place_text"),
                Set.of()
        );
        for (CompiledPolicy p : List.of(policy10, policy11)) {
            Decision d = evaluator.decide(p, f, 1L);
            assertEquals(List.of("crash_with_injury"), d.rules());
            assertEquals(List.of(Capability.AMBULANCE), d.resources());
            assertEquals(Action.SUGGEST_DISPATCH, d.action());
            assertEquals(Urgency.PROMPT_REVIEW, d.urgency());
            assertTrue(d.notes().isEmpty());
        }
    }

    @Test
    void goldenCase2CompoundAndWithoutHazardEvidence() {
        Facts f = new Facts(
                Set.of(Tag.CRASH, Tag.FIRE),
                h(HazardStatus.UNKNOWN, HazardStatus.REPORTED, HazardStatus.REPORTED),
                null, null,
                Set.of("tags.crash", "tags.fire", "hazards.fire", "hazards.trapped"),
                Set.of()
        );
        List<String> expectedRules = List.of(
                "crash_with_entrapment_and_fire",
                "active_fire",
                "reported_entrapment",
                "reported_collision",
                "unlocated_emergency_clarify"
        );
        List<Capability> expectedRes = List.of(Capability.AMBULANCE, Capability.FIRE, Capability.RESCUE);

        Decision d10 = evaluator.decide(policy10, f, 1L);
        assertEquals(expectedRules, d10.rules());
        assertEquals(expectedRes, d10.resources());
        assertEquals(Action.SUGGEST_DISPATCH, d10.action());
        assertEquals(Urgency.PROMPT_REVIEW, d10.urgency());
        assertEquals(List.of(
                "Compound vehicle crash with active fire and trapped occupants.",
                "Location missing: dispatcher must confirm scene pin or request landmark."
        ), d10.notes());

        Decision d11 = evaluator.decide(policy11, f, 1L);
        assertEquals(expectedRules, d11.rules());
        assertEquals(expectedRes, d11.resources());
        assertEquals(Action.SUGGEST_DISPATCH, d11.action());
        assertEquals(Urgency.PROMPT_REVIEW, d11.urgency());
        assertEquals(List.of(
                "Compound vehicle crash with active fire and trapped occupants.",
                "No landmark in report. Check pin status."
        ), d11.notes());

        // Case 2 without hazard evidence normalizes hazards to unknown -> loses 95, 90, 85
        Facts noHazardEv = new Facts(
                Set.of(Tag.CRASH, Tag.FIRE),
                h(HazardStatus.UNKNOWN, HazardStatus.UNKNOWN, HazardStatus.UNKNOWN),
                null, null,
                Set.of("tags.crash", "tags.fire"),
                Set.of()
        );
        Decision dNoEv = evaluator.decide(policy11, noHazardEv, 2L);
        assertEquals(List.of("reported_collision", "unlocated_emergency_clarify"), dNoEv.rules());
        assertEquals(List.of(Capability.AMBULANCE), dNoEv.resources());
    }

    @Test
    void goldenCase3Faizabad() {
        Facts f = new Facts(
                Set.of(Tag.CRASH),
                h(HazardStatus.REPORTED, HazardStatus.DENIED, HazardStatus.UNKNOWN),
                4, "فیض آباد پل",
                Set.of("tags.crash", "hazards.injury", "hazards.fire", "affected", "place_text"),
                Set.of()
        );
        Decision d10 = evaluator.decide(policy10, f, 1L);
        assertEquals(List.of("mass_casualty_triage", "crash_with_injury"), d10.rules());
        assertEquals(List.of(Capability.AMBULANCE, Capability.RESCUE), d10.resources());
        assertEquals(List.of("Mass-casualty threshold reached (>= 3 affected): dual ambulance + rescue staging."), d10.notes());

        Decision d11 = evaluator.decide(policy11, f, 1L);
        assertEquals(List.of("mass_casualty_triage", "crash_with_injury"), d11.rules());
        assertEquals(List.of(Capability.AMBULANCE, Capability.RESCUE), d11.resources());
        assertEquals(List.of("Mass-casualty threshold reached (>= 3 affected): request one ambulance and one rescue capability."), d11.notes());
    }

    @Test
    void goldenCases4And5And6() {
        Facts office = new Facts(Set.of(), h(HazardStatus.UNKNOWN, HazardStatus.UNKNOWN, HazardStatus.UNKNOWN),
                null, null, Set.of("action"), Set.of(Flag.EXPLICIT_NON_EMERGENCY));
        Facts utility = new Facts(Set.of(), h(HazardStatus.UNKNOWN, HazardStatus.UNKNOWN, HazardStatus.UNKNOWN),
                null, "Blue Area", Set.of("action", "place_text"), Set.of(Flag.EXPLICIT_REFERRAL));
        Facts ambiguous = new Facts(Set.of(), h(HazardStatus.UNKNOWN, HazardStatus.UNKNOWN, HazardStatus.UNKNOWN),
                null, null, Set.of(), Set.of());

        for (CompiledPolicy p : List.of(policy10, policy11)) {
            Decision d4 = evaluator.decide(p, office, 1L);
            assertEquals(List.of("explicit_non_emergency"), d4.rules());
            assertTrue(d4.resources().isEmpty());
            assertEquals(Action.REVIEW_NON_EMERGENCY, d4.action());
            assertEquals(Urgency.STANDARD_REVIEW, d4.urgency());

            Decision d5 = evaluator.decide(p, utility, 1L);
            assertEquals(List.of("explicit_referral"), d5.rules());
            assertTrue(d5.resources().isEmpty());
            assertEquals(Action.REVIEW_REFERRAL, d5.action());
            assertEquals(Urgency.STANDARD_REVIEW, d5.urgency());

            Decision d6 = evaluator.decide(p, ambiguous, 1L);
            assertEquals(List.of("insufficient_detail"), d6.rules());
            assertTrue(d6.resources().isEmpty());
            assertEquals(Action.CLARIFY, d6.action());
            assertEquals(Urgency.UNKNOWN, d6.urgency());
        }
    }

    @Test
    void goldenCases7Through10() {
        // Case 7: suppression
        Facts suppressed = new Facts(
                Set.of(),
                h(HazardStatus.UNKNOWN, HazardStatus.DENIED, HazardStatus.UNKNOWN),
                null, null,
                Set.of("tags.fire", "hazards.fire"),
                Set.of(Flag.FIRE_TAG_SUPPRESSED)
        );
        Decision d7_11 = evaluator.decide(policy11, suppressed, 1L);
        assertEquals(List.of("fire_denied_safety_guard", "insufficient_detail"), d7_11.rules());
        assertEquals(Action.CLARIFY, d7_11.action());
        assertEquals(Urgency.UNKNOWN, d7_11.urgency());
        assertEquals(List.of("Safety guard: fire tag suppressed because caller explicitly denied fire."), d7_11.notes());

        Decision d7_10 = evaluator.decide(policy10, suppressed, 1L);
        assertEquals(List.of("insufficient_detail"), d7_10.rules());

        // Case 8: missing landmark (placeText null, pin handled outside IDRL)
        Facts missingLandmark = new Facts(
                Set.of(Tag.MEDICAL),
                h(HazardStatus.UNKNOWN, HazardStatus.UNKNOWN, HazardStatus.UNKNOWN),
                null, null,
                Set.of("tags.medical"),
                Set.of()
        );
        for (CompiledPolicy p : List.of(policy10, policy11)) {
            Decision d8 = evaluator.decide(p, missingLandmark, 1L);
            assertEquals(List.of("medical_emergency", "unlocated_emergency_clarify"), d8.rules());
            assertEquals(List.of(Capability.AMBULANCE), d8.resources());
            assertEquals(Action.SUGGEST_DISPATCH, d8.action());
            assertEquals(Urgency.PROMPT_REVIEW, d8.urgency());
        }

        // Case 9: standalone trapped + referral
        Facts trappedReferral = new Facts(
                Set.of(),
                h(HazardStatus.UNKNOWN, HazardStatus.UNKNOWN, HazardStatus.REPORTED),
                null, null,
                Set.of("hazards.trapped", "action"),
                Set.of(Flag.EXPLICIT_REFERRAL)
        );
        Decision d9_11 = evaluator.decide(policy11, trappedReferral, 1L);
        assertEquals(List.of("reported_entrapment", "unlocated_emergency_clarify"), d9_11.rules());
        assertEquals(List.of(Capability.RESCUE), d9_11.resources());
        assertEquals(Action.SUGGEST_DISPATCH, d9_11.action());

        Decision d9_10 = evaluator.decide(policy10, trappedReferral, 1L);
        assertEquals(List.of("reported_entrapment", "explicit_referral"), d9_10.rules());
        assertEquals(List.of(Capability.RESCUE), d9_10.resources());
        assertEquals(Action.SUGGEST_DISPATCH, d9_10.action());

        // Case 10: weak fire tag only, unknown fire, place present (Appendix C Rule 10 includes TAG "fire")
        Facts weakFire = new Facts(
                Set.of(Tag.FIRE),
                h(HazardStatus.UNKNOWN, HazardStatus.UNKNOWN, HazardStatus.UNKNOWN),
                null, "Sector G-9",
                Set.of("tags.fire", "place_text"),
                Set.of()
        );
        for (CompiledPolicy p : List.of(policy10, policy11)) {
            Decision d10_case = evaluator.decide(p, weakFire, 1L);
            assertTrue(d10_case.rules().isEmpty());
            assertTrue(d10_case.resources().isEmpty());
            assertEquals(Action.CLARIFY, d10_case.action());
            assertEquals(Urgency.UNKNOWN, d10_case.urgency());
        }
    }

    @Test
    void minimalTrueAndNearMissFalseForEveryDefaultRule() {
        var unk = h(HazardStatus.UNKNOWN, HazardStatus.UNKNOWN, HazardStatus.UNKNOWN);

        // 100 mass_casualty_triage: affected 3 + crash vs affected 2 + crash
        assertTrue(evaluator.decide(policy11, new Facts(Set.of(Tag.CRASH), unk, 3, "X", Set.of("tags.crash", "affected", "place_text"), Set.of()), 1).rules().contains("mass_casualty_triage"));
        assertFalse(evaluator.decide(policy11, new Facts(Set.of(Tag.CRASH), unk, 2, "X", Set.of("tags.crash", "affected", "place_text"), Set.of()), 1).rules().contains("mass_casualty_triage"));

        // 95 crash_with_entrapment_and_fire: crash + fire + trapped vs crash + fire (no trapped)
        assertTrue(evaluator.decide(policy11, new Facts(Set.of(Tag.CRASH, Tag.FIRE), h(HazardStatus.UNKNOWN, HazardStatus.REPORTED, HazardStatus.REPORTED), null, "X", Set.of("tags.crash", "hazards.fire", "hazards.trapped", "place_text"), Set.of()), 1).rules().contains("crash_with_entrapment_and_fire"));
        assertFalse(evaluator.decide(policy11, new Facts(Set.of(Tag.CRASH, Tag.FIRE), h(HazardStatus.UNKNOWN, HazardStatus.REPORTED, HazardStatus.UNKNOWN), null, "X", Set.of("tags.crash", "hazards.fire", "place_text"), Set.of()), 1).rules().contains("crash_with_entrapment_and_fire"));

        // 90 active_fire: fire reported with evidence vs fire unknown
        assertTrue(evaluator.decide(policy11, new Facts(Set.of(Tag.FIRE), h(HazardStatus.UNKNOWN, HazardStatus.REPORTED, HazardStatus.UNKNOWN), null, "X", Set.of("hazards.fire", "place_text"), Set.of()), 1).rules().contains("active_fire"));
        assertFalse(evaluator.decide(policy11, new Facts(Set.of(Tag.FIRE), unk, null, "X", Set.of("tags.fire", "place_text"), Set.of()), 1).rules().contains("active_fire"));

        // 85 reported_entrapment: trapped reported vs trapped denied
        assertTrue(evaluator.decide(policy11, new Facts(Set.of(), h(HazardStatus.UNKNOWN, HazardStatus.UNKNOWN, HazardStatus.REPORTED), null, "X", Set.of("hazards.trapped", "place_text"), Set.of()), 1).rules().contains("reported_entrapment"));
        assertFalse(evaluator.decide(policy11, new Facts(Set.of(), h(HazardStatus.UNKNOWN, HazardStatus.UNKNOWN, HazardStatus.DENIED), null, "X", Set.of("hazards.trapped", "place_text"), Set.of()), 1).rules().contains("reported_entrapment"));

        // 80 crash_with_injury: crash + injury reported vs crash + injury denied
        assertTrue(evaluator.decide(policy11, new Facts(Set.of(Tag.CRASH), h(HazardStatus.REPORTED, HazardStatus.UNKNOWN, HazardStatus.UNKNOWN), null, "X", Set.of("tags.crash", "hazards.injury", "place_text"), Set.of()), 1).rules().contains("crash_with_injury"));
        assertFalse(evaluator.decide(policy11, new Facts(Set.of(Tag.CRASH), h(HazardStatus.DENIED, HazardStatus.UNKNOWN, HazardStatus.UNKNOWN), null, "X", Set.of("tags.crash", "hazards.injury", "place_text"), Set.of()), 1).rules().contains("crash_with_injury"));

        // 75 medical_emergency: injury reported & no crash vs injury reported & crash
        assertTrue(evaluator.decide(policy11, new Facts(Set.of(), h(HazardStatus.REPORTED, HazardStatus.UNKNOWN, HazardStatus.UNKNOWN), null, "X", Set.of("hazards.injury", "place_text"), Set.of()), 1).rules().contains("medical_emergency"));
        assertFalse(evaluator.decide(policy11, new Facts(Set.of(Tag.CRASH), h(HazardStatus.REPORTED, HazardStatus.UNKNOWN, HazardStatus.UNKNOWN), null, "X", Set.of("tags.crash", "hazards.injury", "place_text"), Set.of()), 1).rules().contains("medical_emergency"));

        // 70 reported_collision: crash & injury unknown vs crash & injury reported
        assertTrue(evaluator.decide(policy11, new Facts(Set.of(Tag.CRASH), unk, null, "X", Set.of("tags.crash", "place_text"), Set.of()), 1).rules().contains("reported_collision"));
        assertFalse(evaluator.decide(policy11, new Facts(Set.of(Tag.CRASH), h(HazardStatus.REPORTED, HazardStatus.UNKNOWN, HazardStatus.UNKNOWN), null, "X", Set.of("tags.crash", "hazards.injury", "place_text"), Set.of()), 1).rules().contains("reported_collision"));

        // 65 fire_denied_safety_guard: fire_tag_suppressed + fire denied vs fire denied without suppression flag
        assertTrue(evaluator.decide(policy11, new Facts(Set.of(), h(HazardStatus.UNKNOWN, HazardStatus.DENIED, HazardStatus.UNKNOWN), null, "X", Set.of("tags.fire", "hazards.fire", "place_text"), Set.of(Flag.FIRE_TAG_SUPPRESSED)), 1).rules().contains("fire_denied_safety_guard"));
        assertFalse(evaluator.decide(policy11, new Facts(Set.of(), h(HazardStatus.UNKNOWN, HazardStatus.DENIED, HazardStatus.UNKNOWN), null, "X", Set.of("hazards.fire", "place_text"), Set.of()), 1).rules().contains("fire_denied_safety_guard"));

        // 60 unlocated_emergency_clarify: crash without place vs crash with place
        assertTrue(evaluator.decide(policy11, new Facts(Set.of(Tag.CRASH), unk, null, null, Set.of("tags.crash"), Set.of()), 1).rules().contains("unlocated_emergency_clarify"));
        assertFalse(evaluator.decide(policy11, new Facts(Set.of(Tag.CRASH), unk, null, "X", Set.of("tags.crash", "place_text"), Set.of()), 1).rules().contains("unlocated_emergency_clarify"));

        // 40 explicit_referral: referral + action vs referral + crash
        assertTrue(evaluator.decide(policy11, new Facts(Set.of(), unk, null, null, Set.of("action"), Set.of(Flag.EXPLICIT_REFERRAL)), 1).rules().contains("explicit_referral"));
        assertFalse(evaluator.decide(policy11, new Facts(Set.of(Tag.CRASH), unk, null, "X", Set.of("tags.crash", "action", "place_text"), Set.of(Flag.EXPLICIT_REFERRAL)), 1).rules().contains("explicit_referral"));

        // 35 explicit_non_emergency: non_em + action vs non_em + referral (referral wins in 1.1)
        assertTrue(evaluator.decide(policy11, new Facts(Set.of(), unk, null, null, Set.of("action"), Set.of(Flag.EXPLICIT_NON_EMERGENCY)), 1).rules().contains("explicit_non_emergency"));
        assertFalse(evaluator.decide(policy11, new Facts(Set.of(), unk, null, null, Set.of("action"), Set.of(Flag.EXPLICIT_REFERRAL, Flag.EXPLICIT_NON_EMERGENCY)), 1).rules().contains("explicit_non_emergency"));

        // 10 insufficient_detail: empty vs explicit_referral
        assertTrue(evaluator.decide(policy11, new Facts(Set.of(), unk, null, null, Set.of(), Set.of()), 1).rules().contains("insufficient_detail"));
        assertFalse(evaluator.decide(policy11, new Facts(Set.of(), unk, null, null, Set.of("action"), Set.of(Flag.EXPLICIT_REFERRAL)), 1).rules().contains("insufficient_detail"));
    }
}
