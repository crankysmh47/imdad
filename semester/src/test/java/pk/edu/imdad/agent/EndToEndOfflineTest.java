package pk.edu.imdad.agent;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import pk.edu.imdad.api.ReplayRunner;
import pk.edu.imdad.api.SimulationServer;
import pk.edu.imdad.idrl.IdrlCompiler;
import pk.edu.imdad.idrl.IdrlEvaluator;
import pk.edu.imdad.model.Compilation;
import pk.edu.imdad.model.CompiledPolicy;
import pk.edu.imdad.model.StrictJson;
import pk.edu.imdad.sim.WorldFixtures;

class EndToEndOfflineTest {

    private static CompiledPolicy loadDefault() throws Exception {
        String src = Files.readString(Path.of("src/main/resources/policies/default.idrl"), StandardCharsets.UTF_8);
        return assertInstanceOf(Compilation.Success.class, new IdrlCompiler().compile(src)).policy();
    }

    private static Path resolvePython() {
        Path repoRoot = Path.of("..").toAbsolutePath().normalize();
        Path winVenv = repoRoot.resolve(".venv/Scripts/python.exe");
        if (Files.isExecutable(winVenv)) {
            return winVenv;
        }
        Path unixVenv = repoRoot.resolve(".venv/bin/python");
        if (Files.isExecutable(unixVenv)) {
            return unixVenv;
        }
        return Path.of("python");
    }

    @Test
    void pythonBridgeToJavaEngineFailoverPolicySwapAndReplay(
            @org.junit.jupiter.api.io.TempDir Path tempDir
    ) throws Exception {
        CompiledPolicy def = loadDefault();
        try (SimulationCoordinator coord = new SimulationCoordinator("demo1", WorldFixtures.demo(), def, new IdrlEvaluator());
             SimulationServer server = new SimulationServer(0, coord, new IdrlCompiler(), def)) {
            server.start();
            String base = "http://127.0.0.1:" + server.port();

            // 1. Run Python offline Urdu producer against live Java server
            Path repoRoot = Path.of("..").toAbsolutePath().normalize();
            ProcessBuilder pb = new ProcessBuilder(
                    resolvePython().toString(),
                    "-m", "semester.bridge.produce",
                    "--scenario", "urdu",
                    "--base", base,
                    "--run-id", "demo1"
            );
            pb.directory(repoRoot.toFile());
            pb.redirectErrorStream(true);
            Process proc = pb.start();
            String pyOut = new String(proc.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
            assertTrue(proc.waitFor(15, TimeUnit.SECONDS), "Python bridge timed out: " + pyOut);
            assertEquals(0, proc.exitValue(), "Python bridge failed: " + pyOut);

            HttpClient client = HttpClient.newHttpClient();
            var st1 = StrictJson.parseTree(client.send(
                    HttpRequest.newBuilder().uri(URI.create(base + "/sim/v1/state")).GET().build(),
                    HttpResponse.BodyHandlers.ofString()).body());
            assertEquals(1, st1.get("cases").size());
            assertEquals("needs_pin", st1.get("cases").get(0).get("phase").asText());
            assertEquals(0, st1.get("bindings").size());

            // 2. Confirm RWP pin -> RWP-A1 held; toggle RWP-A1 offline -> SAD-A2 held; approve -> assigned
            post(client, base + "/sim/v1/events",
                    "{\"runId\":\"demo1\",\"eventId\":\"e-pin\",\"type\":\"pin\",\"caseId\":\"C1\",\"data\":{\"zoneId\":\"RWP\",\"lon\":73.06,\"lat\":33.61,\"confirmed\":true}}");
            var st2 = StrictJson.parseTree(client.send(
                    HttpRequest.newBuilder().uri(URI.create(base + "/sim/v1/state")).GET().build(),
                    HttpResponse.BodyHandlers.ofString()).body());
            assertEquals("RWP-A1", st2.get("bindings").get(0).get("unitId").asText());

            post(client, base + "/sim/v1/events",
                    "{\"runId\":\"demo1\",\"eventId\":\"e-loss\",\"type\":\"availability\",\"data\":{\"unitId\":\"RWP-A1\",\"serviceable\":false}}");
            var st3 = StrictJson.parseTree(client.send(
                    HttpRequest.newBuilder().uri(URI.create(base + "/sim/v1/state")).GET().build(),
                    HttpResponse.BodyHandlers.ofString()).body());
            assertEquals("SAD-A2", st3.get("bindings").get(0).get("unitId").asText());
            String holdId = st3.get("bindings").get(0).get("id").asText();
            long gen = st3.get("cases").get(0).get("generation").asLong();

            post(client, base + "/sim/v1/events",
                    String.format("{\"runId\":\"demo1\",\"eventId\":\"e-app\",\"type\":\"approve\",\"caseId\":\"C1\",\"data\":{\"bindingId\":\"%s\",\"expectedGeneration\":%d}}", holdId, gen));

            // 3. Reset, load threshold (affected=2 -> ambulance only), live-edit rule 100 (>= 3 -> >= 2) -> rescue added!
            post(client, base + "/sim/v1/reset",
                    "{\"currentRunId\":\"demo1\",\"newRunId\":\"demo2\",\"fixture\":\"demo\"}");
            post(client, base + "/sim/v1/scenario",
                    "{\"runId\":\"demo2\",\"eventId\":\"sc-th\",\"name\":\"threshold\"}");
            var st4 = StrictJson.parseTree(client.send(
                    HttpRequest.newBuilder().uri(URI.create(base + "/sim/v1/state")).GET().build(),
                    HttpResponse.BodyHandlers.ofString()).body());
            assertEquals(1, st4.get("bindings").size());
            assertEquals("ambulance", st4.get("bindings").get(0).get("capability").asText());

            String updatedPolicy = def.normalizedSource().replace("AFFECTED >= 3", "AFFECTED >= 2");
            post(client, base + "/sim/v1/policy/activate",
                    StrictJson.stringify(Map.of(
                            "runId", "demo2",
                            "eventId", "pol-2",
                            "source", updatedPolicy,
                            "expectedHash", def.hash()
                    )));
            var st5 = StrictJson.parseTree(client.send(
                    HttpRequest.newBuilder().uri(URI.create(base + "/sim/v1/state")).GET().build(),
                    HttpResponse.BodyHandlers.ofString()).body());
            assertEquals(2, st5.get("bindings").size());
            List<String> caps = List.of(
                    st5.get("bindings").get(0).get("capability").asText(),
                    st5.get("bindings").get(1).get("capability").asText()
            );
            assertTrue(caps.contains("ambulance") && caps.contains("rescue"));

            // 4. Export journal and replay cleanly
            String journal = client.send(
                    HttpRequest.newBuilder().uri(URI.create(base + "/sim/v1/journal")).GET().build(),
                    HttpResponse.BodyHandlers.ofString()).body();
            Path jPath = tempDir.resolve("e2e.jsonl");
            Files.writeString(jPath, journal, StandardCharsets.UTF_8);
            ReplayRunner.ReplayResult rr = ReplayRunner.replayFile(jPath);
            assertTrue(rr.matched(), rr.message());
        }
    }

    private static void post(HttpClient client, String url, String body) throws Exception {
        var req = HttpRequest.newBuilder()
                .uri(URI.create(url))
                .header("Content-Type", "application/json")
                .header("X-Imdad-Simulation", "1")
                .POST(HttpRequest.BodyPublishers.ofString(body, StandardCharsets.UTF_8))
                .build();
        var resp = client.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        assertEquals(200, resp.statusCode(), "POST " + url + " failed: " + resp.body());
    }
}
