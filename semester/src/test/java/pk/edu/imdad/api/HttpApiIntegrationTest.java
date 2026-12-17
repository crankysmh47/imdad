package pk.edu.imdad.api;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import pk.edu.imdad.agent.SimulationCoordinator;
import pk.edu.imdad.idrl.IdrlCompiler;
import pk.edu.imdad.idrl.IdrlEvaluator;
import pk.edu.imdad.model.Compilation;
import pk.edu.imdad.model.CompiledPolicy;
import pk.edu.imdad.model.StrictJson;
import pk.edu.imdad.sim.WorldFixtures;

class HttpApiIntegrationTest {

    private static CompiledPolicy loadDefault() throws Exception {
        String src = Files.readString(Path.of("src/main/resources/policies/default.idrl"), StandardCharsets.UTF_8);
        return assertInstanceOf(Compilation.Success.class, new IdrlCompiler().compile(src)).policy();
    }

    private static HttpResponse<String> send(
            HttpClient client,
            String url,
            String method,
            String body,
            String contentType,
            String simHeader,
            String origin
    ) throws Exception {
        var b = HttpRequest.newBuilder().uri(URI.create(url));
        if (contentType != null) b.header("Content-Type", contentType);
        if (simHeader != null) b.header("X-Imdad-Simulation", simHeader);
        if (origin != null) b.header("Origin", origin);
        if ("POST".equals(method)) {
            b.POST(HttpRequest.BodyPublishers.ofString(body == null ? "" : body, StandardCharsets.UTF_8));
        } else {
            b.GET();
        }
        return client.send(b.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
    }

    @Test
    void exercisesAllTenEndpointsSecurityChecksAndErrorStatuses() throws Exception {
        CompiledPolicy def = loadDefault();
        try (SimulationCoordinator coord = new SimulationCoordinator("demo1", WorldFixtures.demo(), def, new IdrlEvaluator());
             SimulationServer server = new SimulationServer(0, coord, new IdrlCompiler(), def)) {
            server.start();
            String base = "http://127.0.0.1:" + server.port() + "/sim/v1";
            HttpClient client = HttpClient.newHttpClient();

            // 1. GET /health & /state & /policy
            var health = send(client, base + "/health", "GET", null, null, null, null);
            assertEquals(200, health.statusCode());
            var hJson = StrictJson.parseTree(health.body());
            assertEquals("simulation", hJson.get("mode").asText());
            assertEquals("demo1", hJson.get("runId").asText());

            var state = send(client, base + "/state", "GET", null, null, null, null);
            assertEquals(200, state.statusCode());
            assertEquals(5, StrictJson.parseTree(state.body()).get("units").size());

            String rootOrigin = "http://127.0.0.1:" + server.port();
            var htmlResp = send(client, rootOrigin + "/", "GET", null, null, null, null);
            assertEquals(200, htmlResp.statusCode());
            assertTrue(htmlResp.body().contains("SIMULATION ONLY"));
            assertEquals(200, send(client, rootOrigin + "/sim.css", "GET", null, null, null, null).statusCode());
            assertEquals(200, send(client, rootOrigin + "/sim.js", "GET", null, null, null, null).statusCode());
            assertEquals(200, send(client, rootOrigin + "/fonts/fonts.css", "GET", null, null, null, null).statusCode());
            assertEquals(404, send(client, rootOrigin + "/../secret", "GET", null, null, null, null).statusCode());

            var pol = send(client, base + "/policy", "GET", null, null, null, null);
            assertEquals(200, pol.statusCode());
            assertEquals(12, StrictJson.parseTree(pol.body()).get("rules").size());

            // 2. Security / Content-Type / Size / Malformed JSON checks
            var noHdr = send(client, base + "/events", "POST", "{}", "application/json", null, null);
            assertEquals(403, noHdr.statusCode());
            var badOrigin = send(client, base + "/events", "POST", "{}", "application/json", "1", "https://evil.example");
            assertEquals(403, badOrigin.statusCode());
            var badMime = send(client, base + "/events", "POST", "{}", "text/plain", "1", null);
            assertEquals(415, badMime.statusCode());
            var badJson = send(client, base + "/events", "POST", "{bad", "application/json", "1", null);
            assertEquals(400, badJson.statusCode());
            var tooBig = send(client, base + "/events", "POST", " ".repeat(140_000), "application/json", "1", null);
            assertEquals(413, tooBig.statusCode());
            var notFound = send(client, base + "/unknown-route", "GET", null, null, null, null);
            assertEquals(404, notFound.statusCode());

            // 3. POST /policy/validate (valid + invalid)
            var valBad = send(client, base + "/policy/validate", "POST",
                    "{\"source\":\"RULE x PRIORITY 10: WHEN TAG \\\"crash\\\" NOTE \\\"no then\\\"\"}",
                    "application/json", "1", null);
            assertEquals(200, valBad.statusCode());
            assertFalse(StrictJson.parseTree(valBad.body()).get("valid").asBoolean());

            String customPolicy = "RULE only_crash PRIORITY 50: WHEN TAG \"crash\" THEN DISPATCH \"ambulance\", ACTION \"suggest_dispatch\", URGENCY \"prompt_review\"";
            var valOk = send(client, base + "/policy/validate", "POST",
                    StrictJson.stringify(java.util.Map.of("source", customPolicy)),
                    "application/json", "1", null);
            assertEquals(200, valOk.statusCode());
            assertTrue(StrictJson.parseTree(valOk.body()).get("valid").asBoolean());

            // 4. POST /events + POST /batch + POST /scenario
            String evJson = Files.readString(Path.of("contracts/examples/event-facts.json"), StandardCharsets.UTF_8);
            var evResp = send(client, base + "/events", "POST", evJson, "application/json", "1", null);
            assertEquals(200, evResp.statusCode());

            // Stale revision returns 409 with error envelope (no stack trace)
            var staleResp = send(client, base + "/events", "POST",
                    evJson.replace("\"e1\"", "\"e1-dup\""), "application/json", "1", null);
            assertEquals(409, staleResp.statusCode());
            var errJson = StrictJson.parseTree(staleResp.body());
            assertEquals("STALE_REVISION", errJson.get("code").asText());
            assertFalse(staleResp.body().contains("at pk.edu"));

            // Batch
            String batchJson = """
                    {"runId":"demo1","eventId":"b-http","events":[
                      {"runId":"demo1","eventId":"b1","type":"pin","caseId":"C1","data":{"zoneId":"RWP","lon":73.06,"lat":33.61,"confirmed":true}},
                      {"runId":"demo1","eventId":"b2","type":"availability","data":{"unitId":"RWP-A1","serviceable":false}}
                    ]}
                    """;
            var batchResp = send(client, base + "/batch", "POST", batchJson, "application/json", "1", null);
            assertEquals(200, batchResp.statusCode());

            // Policy activate (wrong hash -> 409, invalid source -> 422, right hash -> 200)
            var actBadPol = send(client, base + "/policy/activate", "POST",
                    StrictJson.stringify(java.util.Map.of("runId", "demo1", "eventId", "pa-bad", "source", "bad", "expectedHash", def.hash())),
                    "application/json", "1", null);
            assertEquals(422, actBadPol.statusCode());

            var actStale = send(client, base + "/policy/activate", "POST",
                    StrictJson.stringify(java.util.Map.of("runId", "demo1", "eventId", "pa-stale", "source", customPolicy, "expectedHash", "0".repeat(64))),
                    "application/json", "1", null);
            assertEquals(409, actStale.statusCode());

            var actOk = send(client, base + "/policy/activate", "POST",
                    StrictJson.stringify(java.util.Map.of("runId", "demo1", "eventId", "pa-ok", "source", customPolicy, "expectedHash", def.hash())),
                    "application/json", "1", null);
            assertEquals(200, actOk.statusCode());

            // Scenario threshold on existing C1? Test reset first then scenario
            var resetResp = send(client, base + "/reset", "POST",
                    "{\"currentRunId\":\"demo1\",\"newRunId\":\"demo2\",\"fixture\":\"demo\"}",
                    "application/json", "1", null);
            assertEquals(200, resetResp.statusCode());
            assertEquals("demo2", StrictJson.parseTree(resetResp.body()).get("runId").asText());

            var scenResp = send(client, base + "/scenario", "POST",
                    "{\"runId\":\"demo2\",\"eventId\":\"sc-1\",\"name\":\"threshold\"}",
                    "application/json", "1", null);
            assertEquals(200, scenResp.statusCode());

            // GET /journal
            var journalResp = send(client, base + "/journal", "GET", null, null, null, null);
            assertEquals(200, journalResp.statusCode());
            assertTrue(journalResp.body().contains("\"kind\":\"digest\""));
        }
    }
}
