package pk.edu.imdad.api;

import com.fasterxml.jackson.databind.JsonNode;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import pk.edu.imdad.agent.SimulationCoordinator;
import pk.edu.imdad.idrl.IdrlCompiler;
import pk.edu.imdad.idrl.IdrlEvaluator;
import pk.edu.imdad.model.CanonicalHash;
import pk.edu.imdad.model.Compilation;
import pk.edu.imdad.model.CompiledPolicy;
import pk.edu.imdad.model.EventEnvelope;
import pk.edu.imdad.model.StrictJson;
import pk.edu.imdad.sim.WorldFixtures;

/**
 * Headless deterministic journal replay verifier comparing canonical cycle digests.
 */
public final class ReplayRunner {
    /**
     * Result of replaying a journal file.
     *
     * @param matched true if every cycle digest matched the recorded journal
     * @param cyclesVerified total committed cycles verified
     * @param finalDigest SHA-256 hex digest of final replayed state
     * @param mismatchCycle sequence number of first mismatching cycle, or -1 if matched
     * @param firstDiffPath first differing canonical JSON path on mismatch, else null
     * @param message summary message
     */
    public record ReplayResult(
            boolean matched,
            int cyclesVerified,
            String finalDigest,
            long mismatchCycle,
            String firstDiffPath,
            String message
    ) {
    }

    private ReplayRunner() {
    }

    /**
     * Replays a JSONL journal file from clean initial state and verifies cycle-by-cycle digests.
     *
     * @param journalPath path to JSONL journal
     * @return verification result
     */
    public static ReplayResult replayFile(Path journalPath) {
        Objects.requireNonNull(journalPath, "journalPath");
        try {
            List<String> lines = Files.readAllLines(journalPath, StandardCharsets.UTF_8);
            JsonNode header = null;
            Map<String, CompiledPolicy> policies = new HashMap<>();
            List<JsonNode> commands = new ArrayList<>();
            String expectedFinalDigest = null;
            IdrlCompiler compiler = new IdrlCompiler();

            for (String line : lines) {
                if (line.isBlank()) {
                    continue;
                }
                JsonNode obj = StrictJson.parseTree(line);
                String kind = obj.path("kind").asText("");
                switch (kind) {
                    case "header" -> header = obj;
                    case "policy" -> {
                        String hash = obj.get("hash").asText();
                        String src = obj.get("source").asText();
                        Compilation comp = compiler.compile(src);
                        if (!(comp instanceof Compilation.Success ok)) {
                            return new ReplayResult(false, 0, "", -1, "policy." + hash, "Failed to compile recorded policy");
                        }
                        policies.put(hash, ok.policy());
                    }
                    case "command" -> commands.add(obj);
                    case "digest" -> expectedFinalDigest = obj.get("sha256").asText();
                    default -> { /* trace lines are ignored on replay; recomputed from commands */ }
                }
            }

            if (header == null) {
                return new ReplayResult(false, 0, "", -1, "header", "Journal missing header record");
            }
            String runId = header.get("runId").asText();
            String fixtureName = header.get("fixture").asText();
            String initialHash = header.get("initialPolicyHash").asText();
            CompiledPolicy initialPolicy = policies.get(initialHash);
            if (initialPolicy == null) {
                return new ReplayResult(false, 0, "", -1, "initialPolicyHash", "Missing initial policy in journal");
            }

            WorldFixtures.Fixture fixture = "stress".equals(fixtureName) ? WorldFixtures.stress() : WorldFixtures.demo();
            int verified = 0;
            String currentDigest;

            try (SimulationCoordinator coord = new SimulationCoordinator(runId, fixture, initialPolicy, new IdrlEvaluator())) {
                for (JsonNode cmd : commands) {
                    long seq = cmd.get("seq").asLong();
                    String cmdType = cmd.get("commandType").asText();
                    JsonNode payload = cmd.get("payload");
                    String expectedCycleDigest = cmd.get("cycleDigest").asText();

                    switch (cmdType) {
                        case "event" -> coord.submit(StrictJson.parseEventNode(payload));
                        case "batch" -> {
                            String bRunId = payload.get("runId").asText();
                            String bEventId = payload.get("eventId").asText();
                            List<EventEnvelope> batch = new ArrayList<>();
                            for (JsonNode childStr : payload.get("events")) {
                                batch.add(StrictJson.parseEvent(childStr.asText()));
                            }
                            coord.submitBatch(bRunId, bEventId, batch);
                        }
                        case "policy_activate" -> {
                            String pRunId = payload.get("runId").asText();
                            String pEventId = payload.get("eventId").asText();
                            String expectedHash = payload.get("expectedHash").asText();
                            String src = payload.get("source").asText();
                            CompiledPolicy pol = ((Compilation.Success) compiler.compile(src)).policy();
                            coord.replace(pol, expectedHash, pRunId, pEventId);
                        }
                        default -> {
                            return new ReplayResult(false, verified, "", seq, "commandType", "Unknown commandType: " + cmdType);
                        }
                    }

                    String actualJson = SimulationCoordinator.canonicalWorldJson(coord.snapshot());
                    String actualDigest = CanonicalHash.sha256Hex(actualJson);
                    verified++;
                    if (!expectedCycleDigest.equals(actualDigest)) {
                        return new ReplayResult(
                                false, verified, actualDigest, seq, "cycle[" + seq + "].digest",
                                "Cycle " + seq + " digest mismatch: expected " + expectedCycleDigest + " got " + actualDigest
                        );
                    }
                }
                currentDigest = CanonicalHash.sha256Hex(SimulationCoordinator.canonicalWorldJson(coord.snapshot()));
            }

            if (expectedFinalDigest != null && !expectedFinalDigest.equals(currentDigest)) {
                return new ReplayResult(false, verified, currentDigest, -1, "digest.sha256",
                        "Final digest mismatch: expected " + expectedFinalDigest + " got " + currentDigest);
            }
            return new ReplayResult(true, verified, currentDigest, -1, null,
                    "Replay matched across " + verified + " cycles (sha256=" + currentDigest + ")");
        } catch (Exception e) {
            return new ReplayResult(false, 0, "", -1, "exception", "Replay failed: " + e.getMessage());
        }
    }

    /**
     * Finds the first differing JSON path between two canonical JSON documents (helper for diagnostics/tests).
     *
     * @param leftJson left JSON string
     * @param rightJson right JSON string
     * @return first differing dotted path, or null when identical
     */
    public static String firstDiffPath(String leftJson, String rightJson) {
        JsonNode a = StrictJson.parseTree(leftJson);
        JsonNode b = StrictJson.parseTree(rightJson);
        return diffNode(a, b, "$");
    }

    private static String diffNode(JsonNode a, JsonNode b, String path) {
        if (Objects.equals(a, b)) {
            return null;
        }
        if (a == null || b == null || a.getNodeType() != b.getNodeType()) {
            return path;
        }
        if (a.isObject()) {
            Iterator<String> names = a.fieldNames();
            while (names.hasNext()) {
                String f = names.next();
                if (!b.has(f)) {
                    return path + "." + f;
                }
                String sub = diffNode(a.get(f), b.get(f), path + "." + f);
                if (sub != null) {
                    return sub;
                }
            }
            Iterator<String> bNames = b.fieldNames();
            while (bNames.hasNext()) {
                String f = bNames.next();
                if (!a.has(f)) {
                    return path + "." + f;
                }
            }
        }
        if (a.isArray()) {
            int min = Math.min(a.size(), b.size());
            for (int i = 0; i < min; i++) {
                String sub = diffNode(a.get(i), b.get(i), path + "[" + i + "]");
                if (sub != null) {
                    return sub;
                }
            }
            return path + "[" + min + "]";
        }
        return path;
    }
}
