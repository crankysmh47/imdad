package pk.edu.imdad.agent;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import pk.edu.imdad.idrl.IdrlCompiler;
import pk.edu.imdad.idrl.IdrlEvaluator;
import pk.edu.imdad.model.Action;
import pk.edu.imdad.model.Binding;
import pk.edu.imdad.model.BindingStage;
import pk.edu.imdad.model.Capability;
import pk.edu.imdad.model.CasePhase;
import pk.edu.imdad.model.CaseSnapshot;
import pk.edu.imdad.model.CloseReason;
import pk.edu.imdad.model.Compilation;
import pk.edu.imdad.model.CompiledPolicy;
import pk.edu.imdad.model.Decision;
import pk.edu.imdad.model.DomainException;
import pk.edu.imdad.model.ErrorCode;
import pk.edu.imdad.model.EventEnvelope;
import pk.edu.imdad.model.EventPayload;
import pk.edu.imdad.model.EventType;
import pk.edu.imdad.model.Facts;
import pk.edu.imdad.model.Hazard;
import pk.edu.imdad.model.HazardStatus;
import pk.edu.imdad.model.Pin;
import pk.edu.imdad.model.Receipt;
import pk.edu.imdad.model.StrictJson;
import pk.edu.imdad.model.Tag;
import pk.edu.imdad.model.Urgency;
import pk.edu.imdad.model.WorldView;
import pk.edu.imdad.model.ports.Evaluator;
import pk.edu.imdad.sim.WorldFixtures;

class CoordinatorBehaviorTest {

    private static CompiledPolicy compileDefault() throws Exception {
        String src = Files.readString(Path.of("src/main/resources/policies/default.idrl"), StandardCharsets.UTF_8);
        return assertInstanceOf(Compilation.Success.class, new IdrlCompiler().compile(src)).policy();
    }

    private static Facts crashFacts(Integer affected, String place) {
        Set<String> ev = place == null ? Set.of("tags.crash", "hazards.injury") : Set.of("tags.crash", "hazards.injury", "place_text");
        if (affected != null) {
            ev = new java.util.HashSet<>(ev);
            ev.add("affected");
        }
        return new Facts(
                Set.of(Tag.CRASH),
                Map.of(Hazard.INJURY, HazardStatus.REPORTED, Hazard.FIRE, HazardStatus.UNKNOWN, Hazard.TRAPPED, HazardStatus.UNKNOWN),
                affected, place, ev, Set.of()
        );
    }

    private static EventEnvelope factsEv(String runId, String eventId, String caseId, long rev, Facts facts) {
        var payload = new EventPayload.FactsPayload(facts);
        String hash = StrictJson.computeEnvelopePayloadHash(EventType.FACTS, caseId, rev, payload);
        return new EventEnvelope(runId, eventId, EventType.FACTS, caseId, rev, payload, hash);
    }

    private static EventEnvelope pinEv(String runId, String eventId, String caseId, String zone, boolean confirmed) {
        var payload = new EventPayload.PinPayload(new Pin(zone, 73.06, 33.61, confirmed));
        String hash = StrictJson.computeEnvelopePayloadHash(EventType.PIN, caseId, null, payload);
        return new EventEnvelope(runId, eventId, EventType.PIN, caseId, null, payload, hash);
    }

    private static EventEnvelope availEv(String runId, String eventId, String unitId, boolean serviceable) {
        var payload = new EventPayload.AvailabilityPayload(unitId, serviceable);
        String hash = StrictJson.computeEnvelopePayloadHash(EventType.AVAILABILITY, null, null, payload);
        return new EventEnvelope(runId, eventId, EventType.AVAILABILITY, null, null, payload, hash);
    }

    private static EventEnvelope tickEv(String runId, String eventId, int seconds) {
        var payload = new EventPayload.TickPayload(seconds);
        String hash = StrictJson.computeEnvelopePayloadHash(EventType.TICK, null, null, payload);
        return new EventEnvelope(runId, eventId, EventType.TICK, null, null, payload, hash);
    }

    private static EventEnvelope approveEv(String runId, String eventId, String caseId, String bindingId, long gen) {
        var payload = new EventPayload.ApprovePayload(bindingId, gen);
        String hash = StrictJson.computeEnvelopePayloadHash(EventType.APPROVE, caseId, null, payload);
        return new EventEnvelope(runId, eventId, EventType.APPROVE, caseId, null, payload, hash);
    }

    private static EventEnvelope closeEv(String runId, String eventId, String caseId) {
        var payload = new EventPayload.ClosePayload(CloseReason.COMPLETED);
        String hash = StrictJson.computeEnvelopePayloadHash(EventType.CLOSE, caseId, null, payload);
        return new EventEnvelope(runId, eventId, EventType.CLOSE, caseId, null, payload, hash);
    }

    private static EventEnvelope retryEv(String runId, String eventId, String caseId) {
        var payload = new EventPayload.RetryPayload();
        String hash = StrictJson.computeEnvelopePayloadHash(EventType.RETRY, caseId, null, payload);
        return new EventEnvelope(runId, eventId, EventType.RETRY, caseId, null, payload, hash);
    }

    private static CaseSnapshot findCase(WorldView w, String caseId) {
        return w.cases().stream().filter(c -> c.caseId().equals(caseId)).findFirst().orElseThrow();
    }

    @Test
    void closedLoopFailoverApprovalAndCloseFlow() throws Exception {
        try (SimulationCoordinator coord = new SimulationCoordinator("r1", WorldFixtures.demo(), compileDefault(), new IdrlEvaluator())) {
            coord.submit(factsEv("r1", "e1", "C1", 1, crashFacts(1, null)));
            CaseSnapshot c1 = findCase(coord.snapshot(), "C1");
            assertEquals(CasePhase.NEEDS_PIN, c1.phase());
            assertTrue(coord.snapshot().bindings().isEmpty());

            // Confirm RWP pin -> RWP-A1 held
            coord.submit(pinEv("r1", "e2", "C1", "RWP", true));
            WorldView w2 = coord.snapshot();
            c1 = findCase(w2, "C1");
            assertEquals(CasePhase.HELD, c1.phase());
            assertEquals(1, w2.bindings().size());
            assertEquals("RWP-A1", w2.bindings().get(0).unitId());

            // Lose RWP-A1 -> automatic failover to SAD-A2
            coord.submit(availEv("r1", "e3", "RWP-A1", false));
            WorldView w3 = coord.snapshot();
            assertEquals("SAD-A2", w3.bindings().get(0).unitId());
            assertEquals(BindingStage.HELD, w3.bindings().get(0).stage());
            assertTrue(w3.traces().stream().anyMatch(t -> t.actualChanges().stream().anyMatch(s -> s.contains("UNIT_LOST"))));

            // Stale generation approval returns 409 without mutating
            String holdId = w3.bindings().get(0).id();
            DomainException stale = assertThrows(DomainException.class,
                    () -> coord.submit(approveEv("r1", "e4-bad", "C1", holdId, 1L)));
            assertEquals(ErrorCode.STALE_GENERATION, stale.code());

            // Valid approval transitions to ASSIGNED
            long gen = findCase(w3, "C1").generation();
            coord.submit(approveEv("r1", "e4", "C1", holdId, gen));
            WorldView w4 = coord.snapshot();
            assertEquals(CasePhase.ASSIGNED, findCase(w4, "C1").phase());
            assertEquals(BindingStage.ASSIGNED, w4.bindings().get(0).stage());

            // Duplicate approval with same eventId replays idempotently; new eventId returns 409
            Receipt replay = coord.submit(approveEv("r1", "e4", "C1", holdId, gen));
            assertTrue(replay.idempotentReplay());
            DomainException dupNew = assertThrows(DomainException.class,
                    () -> coord.submit(approveEv("r1", "e4-dup", "C1", holdId, gen)));
            assertEquals(ErrorCode.ASSIGNMENT_CONFLICT, dupNew.code());

            // Close releases SAD-A2
            coord.submit(closeEv("r1", "e5", "C1"));
            WorldView w5 = coord.snapshot();
            assertEquals(CasePhase.CLOSED, findCase(w5, "C1").phase());
            assertTrue(w5.bindings().isEmpty());
        }
    }

    @Test
    void holdExpiryAt120AndShortageEscalationAt60WithChronologicalTickOrder() throws Exception {
        try (SimulationCoordinator coord = new SimulationCoordinator("r1", WorldFixtures.demo(), compileDefault(), new IdrlEvaluator())) {
            // C1 holds RWP-A1 (only RWP/SAD/ISB amb; exhaust all 3 ambulances to test shortage on C4)
            coord.submit(factsEv("r1", "e1", "C1", 1, crashFacts(1, "RWP")));
            coord.submit(pinEv("r1", "e2", "C1", "RWP", true));
            coord.submit(factsEv("r1", "e3", "C2", 1, crashFacts(1, "SAD")));
            coord.submit(pinEv("r1", "e4", "C2", "SAD", true));
            coord.submit(factsEv("r1", "e5", "C3", 1, crashFacts(1, "ISB")));
            coord.submit(pinEv("r1", "e6", "C3", "ISB", true));

            // C4 needs ambulance -> WAITING (shortage starts at t=0)
            coord.submit(factsEv("r1", "e7", "C4", 1, crashFacts(1, "RWP")));
            coord.submit(pinEv("r1", "e8", "C4", "RWP", true));
            assertEquals(CasePhase.WAITING, findCase(coord.snapshot(), "C4").phase());

            // Tick 59 -> no shortage alert yet, holds still alive
            coord.submit(tickEv("r1", "t1", 59));
            assertTrue(coord.snapshot().alerts().isEmpty());
            assertEquals(3, coord.snapshot().bindings().size());

            // Tick 61 (now = 120): both shortage@60 and hold expiry@120 crossed; both recorded, expiry precedes ties
            coord.submit(tickEv("r1", "t2", 61));
            WorldView after120 = coord.snapshot();
            assertEquals(CasePhase.PAUSED, findCase(after120, "C1").phase());
            assertTrue(after120.traces().stream().anyMatch(t -> t.actualChanges().contains("HOLD_EXPIRED")));
            assertEquals(1, after120.alerts().stream().filter(a -> a.code().equals("SHORTAGE")).count());

            // Retry unpauses C1 and acquires freed ambulance
            coord.submit(retryEv("r1", "r1-retry", "C1"));
            assertEquals(CasePhase.HELD, findCase(coord.snapshot(), "C1").phase());
        }
    }

    @Test
    void workerPoolTimeoutRollsBackWithoutCorruptingPublishedSnapshot() throws Exception {
        Evaluator slowOrFailing = new Evaluator() {
            final AtomicInteger calls = new AtomicInteger();
            @Override
            public Decision decide(CompiledPolicy policy, Facts facts, long revision) {
                if (calls.incrementAndGet() > 1) {
                    throw new RuntimeException("Simulated worker failure");
                }
                return new IdrlEvaluator().decide(policy, facts, revision);
            }
        };

        try (SimulationCoordinator coord = new SimulationCoordinator("r1", WorldFixtures.demo(), compileDefault(), slowOrFailing, 4, 500L)) {
            coord.submit(factsEv("r1", "e1", "C1", 1, crashFacts(1, "RWP")));
            WorldView beforeFail = coord.snapshot();
            DomainException ex = assertThrows(DomainException.class,
                    () -> coord.submit(factsEv("r1", "e2", "C2", 1, crashFacts(1, "SAD"))));
            assertEquals(503, ex.code().httpStatus());
            assertEquals(beforeFail, coord.snapshot());
        }
    }

    @Test
    void approvedUnitSurvivesPolicyChangeUntilConflictFreezesManualReview() throws Exception {
        CompiledPolicy p1 = compileDefault();
        String onlyMedical = """
                RULE med_only PRIORITY 50:
                  WHEN TAG "medical"
                  THEN DISPATCH "ambulance", ACTION "suggest_dispatch", URGENCY "prompt_review"
                """;
        CompiledPolicy p2 = ((Compilation.Success) new IdrlCompiler().compile(onlyMedical)).policy();

        try (SimulationCoordinator coord = new SimulationCoordinator("r1", WorldFixtures.demo(), p1, new IdrlEvaluator())) {
            coord.submit(factsEv("r1", "e1", "C1", 1, crashFacts(1, "RWP")));
            coord.submit(pinEv("r1", "e2", "C1", "RWP", true));
            WorldView held = coord.snapshot();
            Binding b = held.bindings().get(0);
            coord.submit(approveEv("r1", "e3", "C1", b.id(), findCase(held, "C1").generation()));

            // Replace policy with med_only -> C1 is crash (not medical), decision becomes CLARIFY, conflicts with ASSIGNED ambulance -> MANUAL_REVIEW, unit stays assigned
            coord.replace(p2, p1.hash(), "r1", "pol-1");
            WorldView afterSwap = coord.snapshot();
            assertEquals(CasePhase.MANUAL_REVIEW, findCase(afterSwap, "C1").phase());
            assertEquals(1, afterSwap.bindings().size());
            assertEquals(BindingStage.ASSIGNED, afterSwap.bindings().get(0).stage());
        }
    }
}
