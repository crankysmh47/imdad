package pk.edu.imdad.agent;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import pk.edu.imdad.api.ReplayRunner;
import pk.edu.imdad.idrl.IdrlCompiler;
import pk.edu.imdad.idrl.IdrlEvaluator;
import pk.edu.imdad.model.Binding;
import pk.edu.imdad.model.CanonicalHash;
import pk.edu.imdad.model.CasePhase;
import pk.edu.imdad.model.CloseReason;
import pk.edu.imdad.model.Compilation;
import pk.edu.imdad.model.CompiledPolicy;
import pk.edu.imdad.model.DomainException;
import pk.edu.imdad.model.ErrorCode;
import pk.edu.imdad.model.EventEnvelope;
import pk.edu.imdad.model.EventPayload;
import pk.edu.imdad.model.EventType;
import pk.edu.imdad.model.Facts;
import pk.edu.imdad.model.Hazard;
import pk.edu.imdad.model.HazardStatus;
import pk.edu.imdad.model.Pin;
import pk.edu.imdad.model.StrictJson;
import pk.edu.imdad.model.Tag;
import pk.edu.imdad.model.WorldView;
import pk.edu.imdad.model.ports.Evaluator;
import pk.edu.imdad.sim.WorldFixtures;

class ContentionAndReplayTest {

    private static CompiledPolicy loadDefault() throws Exception {
        String src = Files.readString(Path.of("src/main/resources/policies/default.idrl"), StandardCharsets.UTF_8);
        return assertInstanceOf(Compilation.Success.class, new IdrlCompiler().compile(src)).policy();
    }

    private static Facts crashCountOne() {
        return new Facts(
                Set.of(Tag.CRASH),
                Map.of(Hazard.INJURY, HazardStatus.UNKNOWN, Hazard.FIRE, HazardStatus.UNKNOWN, Hazard.TRAPPED, HazardStatus.UNKNOWN),
                1, null, Set.of("tags.crash", "affected"), Set.of()
        );
    }

    @Test
    void hundredCasesBatchTenHoldsNinetyWaitingAndCloseReallocatesC011ToA01() throws Exception {
        CompiledPolicy policy = loadDefault();
        try (SimulationCoordinator coord = new SimulationCoordinator("stress1", WorldFixtures.stress(), policy, new IdrlEvaluator())) {
            List<EventEnvelope> batch = new ArrayList<>(200);
            Facts f = crashCountOne();
            Pin pin = new Pin("RWP", 73.06, 33.61, true);
            for (int i = 1; i <= 100; i++) {
                String cid = String.format("C%03d", i);
                var fp = new EventPayload.FactsPayload(f);
                batch.add(new EventEnvelope("stress1", "f-" + cid, EventType.FACTS, cid, 1L, fp,
                        StrictJson.computeEnvelopePayloadHash(EventType.FACTS, cid, 1L, fp)));
                var pp = new EventPayload.PinPayload(pin);
                batch.add(new EventEnvelope("stress1", "p-" + cid, EventType.PIN, cid, null, pp,
                        StrictJson.computeEnvelopePayloadHash(EventType.PIN, cid, null, pp)));
            }
            coord.submitBatch("stress1", "batch-100", batch);

            WorldView w1 = coord.snapshot();
            assertEquals(10, w1.bindings().size());
            for (int i = 1; i <= 10; i++) {
                String expectedCase = String.format("C%03d", i);
                String expectedUnit = String.format("A%02d", i);
                assertTrue(w1.bindings().stream().anyMatch(b -> b.caseId().equals(expectedCase) && b.unitId().equals(expectedUnit)));
            }
            assertEquals(90, w1.cases().stream().filter(c -> c.phase() == CasePhase.WAITING).count());

            Map<String, String> beforeOther = new java.util.HashMap<>();
            for (Binding b : w1.bindings()) {
                if (!b.caseId().equals("C001")) {
                    beforeOther.put(b.caseId(), b.unitId());
                }
            }

            // Close C001 -> C011 receives A01, all other 9 holds unchanged
            var cp = new EventPayload.ClosePayload(CloseReason.COMPLETED);
            coord.submit(new EventEnvelope("stress1", "close-1", EventType.CLOSE, "C001", null, cp,
                    StrictJson.computeEnvelopePayloadHash(EventType.CLOSE, "C001", null, cp)));

            WorldView w2 = coord.snapshot();
            assertEquals(10, w2.bindings().size());
            assertTrue(w2.bindings().stream().anyMatch(b -> b.caseId().equals("C011") && b.unitId().equals("A01")));
            for (Binding b : w2.bindings()) {
                if (!b.caseId().equals("C011")) {
                    assertEquals(beforeOther.get(b.caseId()), b.unitId());
                }
            }
        }
    }

    @Test
    void hundredConcurrentThreadsCompetingForOneUnitAndWorkerOverlapBarrier() throws Exception {
        CompiledPolicy policy = loadDefault();
        Set<String> workerThreads = ConcurrentHashMap.newKeySet();
        AtomicInteger concurrentNow = new AtomicInteger(0);
        AtomicInteger maxConcurrent = new AtomicInteger(0);
        CyclicBarrier overlapBarrier = new CyclicBarrier(4);
        AtomicInteger barrierTickets = new AtomicInteger(0);
        Evaluator base = new IdrlEvaluator();

        Evaluator instrumented = (pol, facts, rev) -> {
            workerThreads.add(Thread.currentThread().getName());
            int cur = concurrentNow.incrementAndGet();
            maxConcurrent.accumulateAndGet(cur, Math::max);
            if (barrierTickets.getAndIncrement() < 4) {
                try {
                    overlapBarrier.await(2, TimeUnit.SECONDS);
                } catch (Exception ignored) {
                }
            }
            try {
                return base.decide(pol, facts, rev);
            } finally {
                concurrentNow.decrementAndGet();
            }
        };

        try (SimulationCoordinator coord = new SimulationCoordinator("race1", WorldFixtures.stress(), policy, instrumented, 4, 5_000L)) {
            // Take A02..A10 offline so only A01 is available
            for (int i = 2; i <= 10; i++) {
                String uid = String.format("A%02d", i);
                var ap = new EventPayload.AvailabilityPayload(uid, false);
                coord.submit(new EventEnvelope("race1", "off-" + uid, EventType.AVAILABILITY, null, null, ap,
                        StrictJson.computeEnvelopePayloadHash(EventType.AVAILABILITY, null, null, ap)));
            }

            // Release 100 concurrent clients competing for A01
            int clients = 100;
            ExecutorService pool = Executors.newFixedThreadPool(16);
            CountDownLatch startGate = new CountDownLatch(1);
            CountDownLatch done = new CountDownLatch(clients);
            Facts f = crashCountOne();
            Pin pin = new Pin("RWP", 73.06, 33.61, true);

            for (int i = 1; i <= clients; i++) {
                final String cid = String.format("T%03d", i);
                pool.submit(() -> {
                    try {
                        startGate.await();
                        var fp = new EventPayload.FactsPayload(f);
                        coord.submit(new EventEnvelope("race1", "tf-" + cid, EventType.FACTS, cid, 1L, fp,
                                StrictJson.computeEnvelopePayloadHash(EventType.FACTS, cid, 1L, fp)));
                        var pp = new EventPayload.PinPayload(pin);
                        coord.submit(new EventEnvelope("race1", "tp-" + cid, EventType.PIN, cid, null, pp,
                                StrictJson.computeEnvelopePayloadHash(EventType.PIN, cid, null, pp)));
                    } catch (InterruptedException ignored) {
                        Thread.currentThread().interrupt();
                    } finally {
                        done.countDown();
                    }
                });
            }
            startGate.countDown();
            assertTrue(done.await(30, TimeUnit.SECONDS));
            pool.shutdownNow();

            WorldView finalView = coord.snapshot();
            assertEquals(1, finalView.bindings().size());
            assertEquals("A01", finalView.bindings().get(0).unitId());
            assertEquals(99, finalView.cases().stream().filter(c -> c.phase() == CasePhase.WAITING).count());
            assertTrue(maxConcurrent.get() >= 2, "Expected >=2 overlapping evaluator workers, got " + maxConcurrent.get());
            assertTrue(workerThreads.size() >= 2, "Expected >=2 distinct worker thread names: " + workerThreads);
        }
    }

    @Test
    void journalReplayReproducesCanonicalDigestAndDetectsMutation(
            @org.junit.jupiter.api.io.TempDir Path tempDir
    ) throws Exception {
        CompiledPolicy p1 = loadDefault();
        String p2Src = "RULE custom PRIORITY 50: WHEN TAG \"crash\" THEN DISPATCH \"ambulance\", DISPATCH \"rescue\", ACTION \"suggest_dispatch\", URGENCY \"prompt_review\"";
        CompiledPolicy p2 = assertInstanceOf(Compilation.Success.class, new IdrlCompiler().compile(p2Src)).policy();

        String journalText;
        String originalDigest;
        try (SimulationCoordinator coord = new SimulationCoordinator("rep1", WorldFixtures.demo(), p1, new IdrlEvaluator())) {
            Facts f = crashCountOne();
            var fp = new EventPayload.FactsPayload(f);
            coord.submit(new EventEnvelope("rep1", "e1", EventType.FACTS, "C1", 1L, fp,
                    StrictJson.computeEnvelopePayloadHash(EventType.FACTS, "C1", 1L, fp)));
            var pp = new EventPayload.PinPayload(new Pin("RWP", 73.06, 33.61, true));
            coord.submit(new EventEnvelope("rep1", "e2", EventType.PIN, "C1", null, pp,
                    StrictJson.computeEnvelopePayloadHash(EventType.PIN, "C1", null, pp)));
            coord.replace(p2, p1.hash(), "rep1", "e3");
            var tp = new EventPayload.TickPayload(30);
            coord.submit(new EventEnvelope("rep1", "e4", EventType.TICK, null, null, tp,
                    StrictJson.computeEnvelopePayloadHash(EventType.TICK, null, null, tp)));

            originalDigest = CanonicalHash.sha256Hex(SimulationCoordinator.canonicalWorldJson(coord.snapshot()));
            journalText = coord.exportJournalJsonl();
        }

        Path jPath = tempDir.resolve("run.jsonl");
        Files.writeString(jPath, journalText, StandardCharsets.UTF_8);
        ReplayRunner.ReplayResult ok = ReplayRunner.replayFile(jPath);
        assertTrue(ok.matched(), ok.message());
        assertEquals(4, ok.cyclesVerified());
        assertEquals(originalDigest, ok.finalDigest());

        // Mutate tick seconds from 30 to 31 -> must detect mismatch
        String mutated = journalText.replace("\"seconds\":30", "\"seconds\":31");
        Path mutPath = tempDir.resolve("mutated.jsonl");
        Files.writeString(mutPath, mutated, StandardCharsets.UTF_8);
        ReplayRunner.ReplayResult fail = ReplayRunner.replayFile(mutPath);
        assertFalse(fail.matched());
        assertNotNull(fail.firstDiffPath());
    }

    @Test
    void fullCommandQueueReturnsCapacityExceeded503() throws Exception {
        CompiledPolicy policy = loadDefault();
        CountDownLatch blockEval = new CountDownLatch(1);
        Evaluator blockingEval = (pol, facts, rev) -> {
            try {
                blockEval.await(5, TimeUnit.SECONDS);
            } catch (InterruptedException ignored) {
            }
            return new IdrlEvaluator().decide(pol, facts, rev);
        };

        try (SimulationCoordinator coord = new SimulationCoordinator("q1", WorldFixtures.demo(), policy, blockingEval, 1, 2_000L)) {
            Facts f = crashCountOne();
            var fp = new EventPayload.FactsPayload(f);
            String hash = StrictJson.computeEnvelopePayloadHash(EventType.FACTS, "C1", 1L, fp);
            // Submit one blocking event on coordinator thread via async thread, then saturate 512 queue
            ExecutorService submitters = Executors.newCachedThreadPool();
            List<java.util.concurrent.Future<?>> futs = new ArrayList<>();
            for (int i = 0; i < 514; i++) {
                final int idx = i;
                futs.add(submitters.submit(() -> {
                    coord.submit(new EventEnvelope("q1", "e" + idx, EventType.FACTS, "C1", (long) (idx + 1), fp, hash));
                }));
            }
            // Give threads a moment to fill queue
            Thread.sleep(250);
            DomainException fullEx = assertThrows(DomainException.class, () ->
                    coord.submit(new EventEnvelope("q1", "overflow", EventType.FACTS, "C1", 999L, fp, hash)));
            assertEquals(ErrorCode.CAPACITY_EXCEEDED, fullEx.code());
            assertEquals(503, fullEx.code().httpStatus());
            blockEval.countDown();
            submitters.shutdownNow();
        }
    }
}
