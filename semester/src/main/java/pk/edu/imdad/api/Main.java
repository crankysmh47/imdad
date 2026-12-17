package pk.edu.imdad.api;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import pk.edu.imdad.agent.SimulationCoordinator;
import pk.edu.imdad.idrl.IdrlCompiler;
import pk.edu.imdad.idrl.IdrlEvaluator;
import pk.edu.imdad.model.Compilation;
import pk.edu.imdad.model.CompiledPolicy;
import pk.edu.imdad.sim.WorldFixtures;

/**
 * CLI entrypoint launching the Imdad SE314 simulation server, headless stress runner, or journal replayer.
 */
public final class Main {
    private Main() {
    }

    /**
     * Loads and compiles the bundled IDRL 1.1 default policy from classpath resources.
     *
     * @param compiler policy compiler
     * @return compiled default policy
     * @throws IllegalStateException if the bundled policy is missing or invalid
     */
    public static CompiledPolicy loadBundledDefaultPolicy(IdrlCompiler compiler) {
        try (InputStream is = Main.class.getResourceAsStream("/policies/default.idrl")) {
            if (is == null) {
                throw new IllegalStateException("Bundled /policies/default.idrl missing from classpath");
            }
            String src = new String(is.readAllBytes(), StandardCharsets.UTF_8);
            Compilation comp = compiler.compile(src);
            if (comp instanceof Compilation.Failure fail) {
                throw new IllegalStateException("Bundled /policies/default.idrl invalid: " + fail.diagnostics());
            }
            return ((Compilation.Success) comp).policy();
        } catch (IllegalStateException e) {
            throw e;
        } catch (Exception e) {
            throw new IllegalStateException("Failed loading bundled default policy", e);
        }
    }

    /**
     * Application entrypoint.
     *
     * @param args CLI flags ({@code --port}, {@code --workers}, {@code --fixture}, {@code --stress}, {@code --replay})
     * @throws Exception on startup or verification failure
     */
    public static void main(String[] args) throws Exception {
        int port = 8314;
        int workers = SimulationCoordinator.DEFAULT_WORKERS;
        String fixtureName = "demo";
        String runId = "demo1";
        boolean stressMode = false;
        long seed = 314L;
        int reps = 20;
        Path outJson = Path.of("evidence/tests/stress-summary.json");
        Path outMd = Path.of("evidence/tests/stress-summary.md");
        Path replayPath = null;

        for (int i = 0; i < args.length; i++) {
            switch (args[i]) {
                case "--port" -> port = Integer.parseInt(args[++i]);
                case "--workers" -> workers = Integer.parseInt(args[++i]);
                case "--fixture" -> fixtureName = args[++i];
                case "--run-id" -> runId = args[++i];
                case "--stress" -> stressMode = true;
                case "--seed" -> seed = Long.parseLong(args[++i]);
                case "--reps" -> reps = Integer.parseInt(args[++i]);
                case "--out-json" -> outJson = Path.of(args[++i]);
                case "--out-md" -> outMd = Path.of(args[++i]);
                case "--replay" -> replayPath = Path.of(args[++i]);
                default -> throw new IllegalArgumentException("Unknown argument: " + args[i]);
            }
        }

        if (replayPath != null) {
            ReplayRunner.ReplayResult result = ReplayRunner.replayFile(replayPath);
            System.out.println(result.message());
            if (!result.matched()) {
                System.err.println("FIRST_DIFF_PATH=" + result.firstDiffPath());
                System.exit(2);
            }
            return;
        }

        if (stressMode) {
            List<StressRunner.ConfigResult> res = StressRunner.runAndWrite(workers, seed, reps, outJson, outMd);
            int totalFailures = res.stream().mapToInt(StressRunner.ConfigResult::invariantFailures).sum();
            System.out.println("Stress benchmark finished: configs=" + res.size()
                    + " invariantFailures=" + totalFailures
                    + " json=" + outJson.toAbsolutePath()
                    + " md=" + outMd.toAbsolutePath());
            if (totalFailures > 0) {
                System.exit(3);
            }
            return;
        }

        IdrlCompiler compiler = new IdrlCompiler();
        CompiledPolicy defaultPolicy = loadBundledDefaultPolicy(compiler);
        WorldFixtures.Fixture fixture = "stress".equals(fixtureName) ? WorldFixtures.stress() : WorldFixtures.demo();

        SimulationCoordinator coordinator = new SimulationCoordinator(
                runId, fixture, defaultPolicy, new IdrlEvaluator(), workers, SimulationCoordinator.BARRIER_TIMEOUT_MS
        );
        SimulationServer server = new SimulationServer(port, coordinator, compiler, defaultPolicy);
        CountDownLatch stopLatch = new CountDownLatch(1);
        Runtime.getRuntime().addShutdownHook(new Thread(() -> {
            server.close();
            coordinator.close();
            stopLatch.countDown();
        }, "imdad-shutdown"));

        server.start();
        String url = "http://127.0.0.1:" + server.port() + "/";
        System.out.println("Imdad SE314 Simulation Server running at " + url);
        System.out.println("  Run ID   : " + runId + " (fixture=" + fixture.name() + ", workers=" + workers + ")");
        System.out.println("  Policy   : " + defaultPolicy.hash().substring(0, 12));
        System.out.println("  Producer : python -m semester.bridge.produce --scenario urdu --base http://127.0.0.1:" + server.port());
        stopLatch.await();
    }
}
