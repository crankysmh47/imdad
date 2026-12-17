package pk.edu.imdad.api;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import pk.edu.imdad.agent.SimulationCoordinator;
import pk.edu.imdad.idrl.IdrlCompiler;
import pk.edu.imdad.idrl.IdrlEvaluator;
import pk.edu.imdad.model.Compilation;
import pk.edu.imdad.model.CompiledPolicy;
import pk.edu.imdad.model.Decision;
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

/**
 * Headless multi-worker contention benchmark writing JSON and Markdown summaries.
 */
public final class StressRunner {
    /**
     * Summary row for one worker-count configuration.
     *
     * @param workers worker pool size
     * @param repetitions number of seeded repetitions
     * @param seed base PRNG seed
     * @param totalDurationMs total elapsed wall milliseconds
     * @param maxObservedConcurrency maximum parallel evaluator workers observed simultaneously
     * @param invariantFailures number of invariant violations observed (must be 0)
     * @param distinctWorkerThreads distinct worker thread names observed
     */
    public record ConfigResult(
            int workers,
            int repetitions,
            long seed,
            long totalDurationMs,
            int maxObservedConcurrency,
            int invariantFailures,
            List<String> distinctWorkerThreads
    ) {
    }

    private StressRunner() {
    }

    /**
     * Runs the contention benchmark for the specified worker count (or full sweep) and writes JSON/Markdown reports.
     *
     * @param workers primary worker count (also included in sweep {@code [1, 2, 4, 8]})
     * @param seed PRNG seed
     * @param repetitions repetitions per configuration
     * @param outJson output JSON report path (nullable)
     * @param outMd output Markdown report path (nullable)
     * @return list of configuration results
     */
    public static List<ConfigResult> runAndWrite(int workers, long seed, int repetitions, Path outJson, Path outMd) {
        int[] workerConfigs = new int[]{1, 2, 4, 8};
        boolean containsRequested = false;
        for (int w : workerConfigs) {
            if (w == workers) {
                containsRequested = true;
                break;
            }
        }
        List<Integer> configs = new ArrayList<>();
        for (int w : workerConfigs) {
            configs.add(w);
        }
        if (!containsRequested && workers >= 1 && workers <= 16) {
            configs.add(workers);
        }

        CompiledPolicy policy = Main.loadBundledDefaultPolicy(new IdrlCompiler());
        List<ConfigResult> results = new ArrayList<>();
        for (int w : configs) {
            results.add(runConfig(w, seed, repetitions, policy));
        }

        if (outJson != null) {
            try {
                if (outJson.getParent() != null) {
                    Files.createDirectories(outJson.getParent());
                }
                Map<String, Object> report = new LinkedHashMap<>();
                report.put("seed", seed);
                report.put("repetitionsPerConfig", repetitions);
                report.put("results", results);
                Files.writeString(outJson, StrictJson.mapper().writerWithDefaultPrettyPrinter().writeValueAsString(report),
                        StandardCharsets.UTF_8);
            } catch (Exception e) {
                throw new RuntimeException("Failed writing stress JSON report: " + e.getMessage(), e);
            }
        }
        if (outMd != null) {
            try {
                if (outMd.getParent() != null) {
                    Files.createDirectories(outMd.getParent());
                }
                StringBuilder md = new StringBuilder();
                md.append("# Contention & Worker Overlap Stress Summary\n\n");
                md.append("- **Seed:** `").append(seed).append("`\n");
                md.append("- **Repetitions per worker count:** `").append(repetitions).append("`\n\n");
                md.append("| Workers | Repetitions | Duration (ms) | Max Parallel Workers | Distinct Worker Threads | Invariant Failures |\n");
                md.append("|---:|---:|---:|---:|---:|---:|\n");
                for (ConfigResult r : results) {
                    md.append("| ").append(r.workers())
                            .append(" | ").append(r.repetitions())
                            .append(" | ").append(r.totalDurationMs())
                            .append(" | ").append(r.maxObservedConcurrency())
                            .append(" | ").append(r.distinctWorkerThreads().size())
                            .append(" | ").append(r.invariantFailures())
                            .append(" |\n");
                }
                Files.writeString(outMd, md.toString(), StandardCharsets.UTF_8);
            } catch (Exception e) {
                throw new RuntimeException("Failed writing stress Markdown report: " + e.getMessage(), e);
            }
        }
        return results;
    }

    private static ConfigResult runConfig(int workers, long seed, int repetitions, CompiledPolicy policy) {
        long startNs = System.nanoTime();
        int failures = 0;
        int maxConc = 0;
        Set<String> workerNames = ConcurrentHashMap.newKeySet();
        Random rng = new Random(seed + workers);

        for (int rep = 0; rep < repetitions; rep++) {
            AtomicInteger active = new AtomicInteger(0);
            AtomicInteger repMax = new AtomicInteger(0);
            CyclicBarrier overlapBarrier = new CyclicBarrier(workers);
            AtomicInteger barrierUsed = new AtomicInteger(0);
            Evaluator baseEval = new IdrlEvaluator();

            Evaluator instrumented = (pol, facts, rev) -> {
                workerNames.add(Thread.currentThread().getName());
                int cur = active.incrementAndGet();
                repMax.accumulateAndGet(cur, Math::max);
                // First batch of tasks uses a barrier sized strictly to active workers to prove real overlap
                if (workers > 1 && barrierUsed.getAndIncrement() < workers) {
                    try {
                        overlapBarrier.await(2, TimeUnit.SECONDS);
                    } catch (Exception ignored) {
                    }
                }
                try {
                    return baseEval.decide(pol, facts, rev);
                } finally {
                    active.decrementAndGet();
                }
            };

            String runId = "stress-w" + workers + "-r" + rep;
            try (SimulationCoordinator coord = new SimulationCoordinator(runId, WorldFixtures.stress(), policy, instrumented, workers, 5_000L)) {
                // 1. Deterministic 100-case batch against 10 units
                List<EventEnvelope> batch = new ArrayList<>(200);
                List<Integer> order = new ArrayList<>(100);
                for (int i = 1; i <= 100; i++) {
                    order.add(i);
                }
                Collections.shuffle(order, rng);

                Facts f = new Facts(
                        Set.of(Tag.CRASH),
                        Map.of(Hazard.INJURY, HazardStatus.UNKNOWN, Hazard.FIRE, HazardStatus.UNKNOWN, Hazard.TRAPPED, HazardStatus.UNKNOWN),
                        1, null, Set.of("tags.crash", "affected"), Set.of()
                );
                Pin pin = new Pin("RWP", 73.06, 33.61, true);
                for (int idx : order) {
                    String cid = String.format("C%03d", idx);
                    var fp = new EventPayload.FactsPayload(f);
                    batch.add(new EventEnvelope(runId, "f-" + cid, EventType.FACTS, cid, 1L, fp,
                            StrictJson.computeEnvelopePayloadHash(EventType.FACTS, cid, 1L, fp)));
                    var pp = new EventPayload.PinPayload(pin);
                    batch.add(new EventEnvelope(runId, "p-" + cid, EventType.PIN, cid, null, pp,
                            StrictJson.computeEnvelopePayloadHash(EventType.PIN, cid, null, pp)));
                }
                coord.submitBatch(runId, "batch-" + rep, batch);
                WorldView w = coord.snapshot();
                long distinctUnits = w.bindings().stream().map(b -> b.unitId()).distinct().count();
                long heldCount = w.cases().stream().filter(c -> c.phase().name().equals("HELD")).count();
                long waitCount = w.cases().stream().filter(c -> c.phase().name().equals("WAITING")).count();
                if (w.bindings().size() != 10 || distinctUnits != 10 || heldCount != 10 || waitCount != 90) {
                    failures++;
                }

                // 2. Concurrent client latch race against 1 remaining/fresh unit on last rep
                if (rep == 0) {
                    coord.reset(runId, runId + "-race", "stress", policy);
                    // Make A02..A10 unavailable so only A01 competes among 20 concurrent clients
                    for (int u = 2; u <= 10; u++) {
                        String uid = String.format("A%02d", u);
                        var ap = new EventPayload.AvailabilityPayload(uid, false);
                        coord.submit(new EventEnvelope(runId + "-race", "off-" + uid, EventType.AVAILABILITY, null, null, ap,
                                StrictJson.computeEnvelopePayloadHash(EventType.AVAILABILITY, null, null, ap)));
                    }
                    int clients = 20;
                    ExecutorService pool = Executors.newFixedThreadPool(clients);
                    CountDownLatch gate = new CountDownLatch(1);
                    CountDownLatch done = new CountDownLatch(clients);
                    for (int c = 1; c <= clients; c++) {
                        final String cid = String.format("R%03d", c);
                        pool.submit(() -> {
                            try {
                                gate.await();
                                var fp = new EventPayload.FactsPayload(f);
                                coord.submit(new EventEnvelope(runId + "-race", "rf-" + cid, EventType.FACTS, cid, 1L, fp,
                                        StrictJson.computeEnvelopePayloadHash(EventType.FACTS, cid, 1L, fp)));
                                var pp = new EventPayload.PinPayload(pin);
                                coord.submit(new EventEnvelope(runId + "-race", "rp-" + cid, EventType.PIN, cid, null, pp,
                                        StrictJson.computeEnvelopePayloadHash(EventType.PIN, cid, null, pp)));
                            } catch (Exception ignored) {
                            } finally {
                                done.countDown();
                            }
                        });
                    }
                    gate.countDown();
                    done.await(15, TimeUnit.SECONDS);
                    pool.shutdownNow();
                    WorldView raceView = coord.snapshot();
                    if (raceView.bindings().size() != 1) {
                        failures++;
                    }
                }
            } catch (Exception ex) {
                failures++;
            }
            maxConc = Math.max(maxConc, repMax.get());
        }

        long elapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startNs);
        return new ConfigResult(workers, repetitions, seed, elapsedMs, maxConc, failures,
                workerNames.stream().sorted().toList());
    }
}
