package pk.edu.imdad.api;

import com.fasterxml.jackson.databind.JsonNode;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Pattern;
import pk.edu.imdad.agent.SimulationCoordinator;
import pk.edu.imdad.model.Compilation;
import pk.edu.imdad.model.CompiledPolicy;
import pk.edu.imdad.model.Diagnostic;
import pk.edu.imdad.model.DomainException;
import pk.edu.imdad.model.ErrorCode;
import pk.edu.imdad.model.EventEnvelope;
import pk.edu.imdad.model.Receipt;
import pk.edu.imdad.model.StrictJson;
import pk.edu.imdad.model.WorldView;
import pk.edu.imdad.model.ports.PolicyCompiler;

/**
 * Embedded JDK {@code HttpServer} exposing static simulation UI assets and {@code /sim/v1/*} JSON routes
 * bound strictly to loopback {@code 127.0.0.1}.
 */
public final class SimulationServer implements AutoCloseable {
    /** Normal POST body limit (128 KiB). */
    public static final int MAX_BODY_BYTES = 128 * 1024;
    /** Batch POST body limit (2 MiB). */
    public static final int MAX_BATCH_BYTES = 2 * 1024 * 1024;

    private static final Pattern FONT_FILE_PATTERN = Pattern.compile("^/fonts/[A-Za-z0-9._-]+\\.woff2$");
    private static final Pattern ASSET_FILE_PATTERN = Pattern.compile("^/assets/[A-Za-z0-9._-]+\\.(js|css|svg|png|woff2)$");
    private static final Pattern TILE_FILE_PATTERN = Pattern.compile("^/tiles/[A-Za-z0-9._-]+\\.pmtiles$");
    private static final Pattern MAP_GLYPH_PATTERN = Pattern.compile("^/map/fonts/[A-Za-z0-9 _-]+/[0-9]+-[0-9]+\\.pbf$");
    private static final Set<String> SPA_ROUTES = Set.of(
            "/",
            "/index.html",
            "/operations",
            "/policy",
            "/audit",
            "/fleet",
            "/settings",
            "/help",
            "/privacy",
            "/terms",
            "/styleguide",
            "/404"
    );
    private static final Map<String, String> STATIC_ALLOWLIST = Map.of(
            "/sim.css", "/public/sim.css",
            "/sim.js", "/public/sim.js",
            "/fonts/fonts.css", "/public/fonts/fonts.css",
            "/favicon.svg", "/public/favicon.svg",
            "/apple-touch-icon.png", "/public/apple-touch-icon.png",
            "/icon-maskable.png", "/public/icon-maskable.png",
            "/og-image.png", "/public/og-image.png",
            "/manifest.webmanifest", "/public/manifest.webmanifest",
            "/robots.txt", "/public/robots.txt"
    );

    private final HttpServer server;
    private final SimulationCoordinator coordinator;
    private final PolicyCompiler compiler;
    private final CompiledPolicy defaultPolicy;
    private final AtomicReference<String> activePolicySource;
    private final Object adminLock = new Object();

    /**
     * Constructs and binds the simulation HTTP server without starting it yet.
     *
     * @param port port to bind (0 for ephemeral)
     * @param coordinator simulation coordinator
     * @param compiler IDRL compiler
     * @param defaultPolicy bundled default policy for resets
     * @throws IOException if socket binding fails
     */
    public SimulationServer(int port, SimulationCoordinator coordinator, PolicyCompiler compiler, CompiledPolicy defaultPolicy)
            throws IOException {
        this.coordinator = Objects.requireNonNull(coordinator, "coordinator");
        this.compiler = Objects.requireNonNull(compiler, "compiler");
        this.defaultPolicy = Objects.requireNonNull(defaultPolicy, "defaultPolicy");
        this.activePolicySource = new AtomicReference<>(defaultPolicy.normalizedSource());

        InetSocketAddress addr = new InetSocketAddress(InetAddress.getByName("127.0.0.1"), port);
        this.server = HttpServer.create(addr, 64);
        this.server.setExecutor(Executors.newFixedThreadPool(8, r -> {
            Thread t = new Thread(r, "imdad-http");
            t.setDaemon(true);
            return t;
        }));
        this.server.createContext("/", this::handle);
    }

    /**
     * Starts serving HTTP requests.
     */
    public void start() {
        server.start();
    }

    /**
     * Returns the bound local TCP port.
     * @return bound port
     */
    public int port() {
        return server.getAddress().getPort();
    }

    /**
     * Stops the HTTP server cleanly.
     */
    @Override
    public void close() {
        server.stop(1);
    }

    private void handle(HttpExchange ex) throws IOException {
        try {
            if (!isLoopbackHost(ex.getRequestHeaders().getFirst("Host"))) {
                sendError(ex, ErrorCode.FORBIDDEN_ORIGIN, "Host must be loopback", "Host", List.of());
                return;
            }

            String method = ex.getRequestMethod().toUpperCase(Locale.ROOT);
            String path = ex.getRequestURI().getPath();
            if (path == null) {
                sendError(ex, ErrorCode.NOT_FOUND, "Not found", "", List.of());
                return;
            }

            if (!path.startsWith("/sim/v1")) {
                if (!"GET".equals(method) && !"HEAD".equals(method)) {
                    sendError(ex, ErrorCode.NOT_FOUND, "Not found", path, List.of());
                    return;
                }
                serveStatic(ex, path, "HEAD".equals(method));
                return;
            }

            if ("GET".equals(method)) {
                handleGetApi(ex, path);
            } else if ("POST".equals(method)) {
                handlePostApi(ex, path);
            } else {
                sendError(ex, ErrorCode.NOT_FOUND, "Unsupported method for " + path, path, List.of());
            }
        } catch (DomainException de) {
            sendError(ex, de.code(), de.getMessage(), de.path(), de.diagnostics());
        } catch (Exception e) {
            sendError(ex, ErrorCode.INTERNAL_ERROR, "Internal simulation error", "", List.of());
        } finally {
            ex.close();
        }
    }

    private void serveStatic(HttpExchange ex, String path, boolean headOnly) throws IOException {
        String accept = ex.getRequestHeaders().getFirst("Accept");
        boolean wantsHtml = accept != null && accept.toLowerCase(Locale.ROOT).contains("text/html");
        boolean cleanBrowserRoute = !path.contains("..") && !path.contains(".") && !path.startsWith("/sim/");

        String resource;
        String contentType;
        if (SPA_ROUTES.contains(path) || (wantsHtml && cleanBrowserRoute)) {
            resource = "/public/index.html";
            contentType = "text/html; charset=utf-8";
        } else if (STATIC_ALLOWLIST.containsKey(path)) {
            resource = STATIC_ALLOWLIST.get(path);
            contentType = contentTypeForPath(path);
        } else if (FONT_FILE_PATTERN.matcher(path).matches()
                || ASSET_FILE_PATTERN.matcher(path).matches()
                || TILE_FILE_PATTERN.matcher(path).matches()
                || MAP_GLYPH_PATTERN.matcher(path).matches()) {
            resource = "/public" + path;
            contentType = contentTypeForPath(path);
        } else {
            sendError(ex, ErrorCode.NOT_FOUND, "Resource not found", path, List.of());
            return;
        }

        try (InputStream is = SimulationServer.class.getResourceAsStream(resource)) {
            if (is == null) {
                sendError(ex, ErrorCode.NOT_FOUND, "Static asset missing: " + path, path, List.of());
                return;
            }
            byte[] bytes = is.readAllBytes();
            ex.getResponseHeaders().set("Content-Type", contentType);
            ex.getResponseHeaders().set("X-Content-Type-Options", "nosniff");
            ex.getResponseHeaders().set("Referrer-Policy", "no-referrer");
            ex.getResponseHeaders().set("Accept-Ranges", "bytes");
            if (path.endsWith(".pmtiles") || path.endsWith(".pbf") || path.endsWith(".woff2")) {
                ex.getResponseHeaders().set("Cache-Control", "public, max-age=86400");
            }

            String rangeHeader = ex.getRequestHeaders().getFirst("Range");
            if (rangeHeader != null && rangeHeader.startsWith("bytes=")) {
                String spec = rangeHeader.substring("bytes=".length()).split(",")[0].trim();
                int dash = spec.indexOf('-');
                if (dash >= 0 && bytes.length > 0) {
                    long start = dash == 0 ? 0 : Long.parseLong(spec.substring(0, dash));
                    long end = dash == spec.length() - 1
                            ? bytes.length - 1L
                            : Math.min(bytes.length - 1L, Long.parseLong(spec.substring(dash + 1)));
                    if (start >= 0 && start <= end && start < bytes.length) {
                        int len = (int) (end - start + 1);
                        ex.getResponseHeaders().set("Content-Range", "bytes " + start + "-" + end + "/" + bytes.length);
                        ex.sendResponseHeaders(206, headOnly ? -1 : len);
                        if (!headOnly) {
                            try (OutputStream os = ex.getResponseBody()) {
                                os.write(bytes, (int) start, len);
                            }
                        }
                        return;
                    }
                }
            }

            if (headOnly) {
                ex.getResponseHeaders().set("Content-Length", String.valueOf(bytes.length));
                ex.sendResponseHeaders(200, -1);
                return;
            }
            ex.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = ex.getResponseBody()) {
                os.write(bytes);
            }
        }
    }

    private static String contentTypeForPath(String path) {
        if (path.endsWith(".css")) {
            return "text/css; charset=utf-8";
        }
        if (path.endsWith(".js")) {
            return "application/javascript; charset=utf-8";
        }
        if (path.endsWith(".svg")) {
            return "image/svg+xml";
        }
        if (path.endsWith(".png")) {
            return "image/png";
        }
        if (path.endsWith(".woff2")) {
            return "font/woff2";
        }
        if (path.endsWith(".pmtiles") || path.endsWith(".pbf")) {
            return "application/octet-stream";
        }
        if (path.endsWith(".txt")) {
            return "text/plain; charset=utf-8";
        }
        if (path.endsWith(".webmanifest")) {
            return "application/manifest+json; charset=utf-8";
        }
        return "text/html; charset=utf-8";
    }

    private void handleGetApi(HttpExchange ex, String path) throws IOException {
        switch (path) {
            case "/sim/v1/health" -> {
                WorldView w = coordinator.snapshot();
                Map<String, Object> body = new LinkedHashMap<>();
                body.put("status", "ok");
                body.put("mode", "simulation");
                body.put("runId", w.runId());
                body.put("now", w.now());
                body.put("seq", w.seq());
                body.put("policyHash", w.activePolicy().hash());
                body.put("workerCount", coordinator.workerCount());
                sendJson(ex, 200, StrictJson.stringify(body));
            }
            case "/sim/v1/state" -> sendJson(ex, 200, StrictJson.stringify(coordinator.snapshot()));
            case "/sim/v1/policy" -> {
                WorldView w = coordinator.snapshot();
                Map<String, Object> body = new LinkedHashMap<>();
                body.put("source", activePolicySource.get());
                body.put("hash", w.activePolicy().hash());
                body.put("rules", w.activePolicy().rules());
                sendJson(ex, 200, StrictJson.stringify(body));
            }
            case "/sim/v1/journal" -> {
                byte[] bytes = coordinator.exportJournalJsonl().getBytes(StandardCharsets.UTF_8);
                ex.getResponseHeaders().set("Content-Type", "application/x-ndjson; charset=utf-8");
                ex.getResponseHeaders().set("Content-Disposition", "attachment; filename=\"imdad-sim-journal.jsonl\"");
                ex.getResponseHeaders().set("Cache-Control", "no-store");
                ex.getResponseHeaders().set("X-Content-Type-Options", "nosniff");
                ex.sendResponseHeaders(200, bytes.length);
                try (OutputStream os = ex.getResponseBody()) {
                    os.write(bytes);
                }
            }
            default -> sendError(ex, ErrorCode.NOT_FOUND, "Unknown route: " + path, path, List.of());
        }
    }

    private void handlePostApi(HttpExchange ex, String path) throws IOException {
        // Check mutation header and same-origin
        String simHdr = ex.getRequestHeaders().getFirst("X-Imdad-Simulation");
        if (!"1".equals(simHdr)) {
            sendError(ex, ErrorCode.FORBIDDEN_ORIGIN, "Missing required X-Imdad-Simulation: 1 header", "X-Imdad-Simulation", List.of());
            return;
        }
        String origin = ex.getRequestHeaders().getFirst("Origin");
        if (origin != null && !isAllowedOrigin(origin, port())) {
            sendError(ex, ErrorCode.FORBIDDEN_ORIGIN, "Cross-origin POST rejected", "Origin", List.of());
            return;
        }
        String ct = ex.getRequestHeaders().getFirst("Content-Type");
        if (ct == null || !ct.toLowerCase(Locale.ROOT).startsWith("application/json")) {
            sendError(ex, ErrorCode.UNSUPPORTED_MEDIA_TYPE, "Content-Type must be application/json", "Content-Type", List.of());
            return;
        }

        int maxBytes = "/sim/v1/batch".equals(path) ? MAX_BATCH_BYTES : MAX_BODY_BYTES;
        byte[] rawBytes = readBounded(ex.getRequestBody(), maxBytes);
        if (rawBytes == null) {
            sendError(ex, ErrorCode.PAYLOAD_TOO_LARGE, "Request body exceeds maximum allowed size", "", List.of());
            return;
        }
        String rawJson = new String(rawBytes, StandardCharsets.UTF_8);

        switch (path) {
            case "/sim/v1/policy/validate" -> {
                JsonNode root = StrictJson.parseTree(rawJson);
                StrictJson.rejectUnknownFields(root, Set.of("source"), "");
                String source = StrictJson.requireStringField(root, "source", "source");
                Compilation comp = compiler.compile(source);
                Map<String, Object> body = new LinkedHashMap<>();
                switch (comp) {
                    case Compilation.Success ok -> {
                        body.put("valid", true);
                        body.put("diagnostics", List.of());
                        body.put("candidateHash", ok.policy().hash());
                        body.put("rules", ok.policy().rules());
                    }
                    case Compilation.Failure fail -> {
                        body.put("valid", false);
                        body.put("diagnostics", fail.diagnostics());
                        body.put("candidateHash", null);
                        body.put("rules", List.of());
                    }
                }
                sendJson(ex, 200, StrictJson.stringify(body));
            }
            case "/sim/v1/policy/activate" -> {
                JsonNode root = StrictJson.parseTree(rawJson);
                StrictJson.rejectUnknownFields(root, Set.of("runId", "eventId", "source", "expectedHash"), "");
                String runId = StrictJson.requireStringField(root, "runId", "runId");
                String eventId = StrictJson.requireStringField(root, "eventId", "eventId");
                String source = StrictJson.requireStringField(root, "source", "source");
                String expectedHash = StrictJson.requireStringField(root, "expectedHash", "expectedHash");

                Compilation comp = compiler.compile(source);
                if (comp instanceof Compilation.Failure fail) {
                    sendError(ex, ErrorCode.INVALID_POLICY, "Policy compilation failed", "source", fail.diagnostics());
                    return;
                }
                CompiledPolicy compiled = ((Compilation.Success) comp).policy();
                synchronized (adminLock) {
                    Receipt r = coordinator.replace(compiled, expectedHash, runId, eventId);
                    activePolicySource.set(compiled.normalizedSource());
                    Map<String, Object> body = new LinkedHashMap<>();
                    body.put("runId", r.runId());
                    body.put("eventId", r.eventId());
                    body.put("seq", r.seq());
                    body.put("newHash", r.policyHash());
                    body.put("policyHash", r.policyHash());
                    body.put("changedCaseIds", r.changedCaseIds());
                    body.put("logicalTime", r.logicalTime());
                    body.put("idempotentReplay", r.idempotentReplay());
                    sendJson(ex, 200, StrictJson.stringify(body));
                }
            }
            case "/sim/v1/events" -> {
                EventEnvelope ev = StrictJson.parseEvent(rawJson);
                Receipt r = coordinator.submit(ev);
                sendJson(ex, 200, StrictJson.stringify(r));
            }
            case "/sim/v1/batch" -> {
                JsonNode root = StrictJson.parseTree(rawJson);
                StrictJson.rejectUnknownFields(root, Set.of("runId", "eventId", "events"), "");
                String runId = StrictJson.requireStringField(root, "runId", "runId");
                String eventId = StrictJson.requireStringField(root, "eventId", "eventId");
                JsonNode arr = StrictJson.requireArrayField(root, "events", "events");
                List<EventEnvelope> events = new ArrayList<>(arr.size());
                for (int i = 0; i < arr.size(); i++) {
                    events.add(StrictJson.parseEventNode(arr.get(i)));
                }
                Receipt r = coordinator.submitBatch(runId, eventId, events);
                sendJson(ex, 200, StrictJson.stringify(r));
            }
            case "/sim/v1/scenario" -> {
                JsonNode root = StrictJson.parseTree(rawJson);
                StrictJson.rejectUnknownFields(root, Set.of("runId", "eventId", "name"), "");
                String runId = StrictJson.requireStringField(root, "runId", "runId");
                String eventId = StrictJson.requireStringField(root, "eventId", "eventId");
                String name = StrictJson.requireStringField(root, "name", "name");
                Receipt r = coordinator.runScenario(runId, eventId, name);
                sendJson(ex, 200, StrictJson.stringify(r));
            }
            case "/sim/v1/reset" -> {
                JsonNode root = StrictJson.parseTree(rawJson);
                StrictJson.rejectUnknownFields(root, Set.of("currentRunId", "newRunId", "fixture"), "");
                String currentRunId = StrictJson.requireStringField(root, "currentRunId", "currentRunId");
                String newRunId = StrictJson.requireStringField(root, "newRunId", "newRunId");
                String fixture = StrictJson.requireStringField(root, "fixture", "fixture");
                synchronized (adminLock) {
                    WorldView fresh = coordinator.reset(currentRunId, newRunId, fixture, defaultPolicy);
                    activePolicySource.set(defaultPolicy.normalizedSource());
                    sendJson(ex, 200, StrictJson.stringify(fresh));
                }
            }
            default -> sendError(ex, ErrorCode.NOT_FOUND, "Unknown route: " + path, path, List.of());
        }
    }

    private static byte[] readBounded(InputStream is, int maxBytes) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int total = 0;
        int n;
        while ((n = is.read(buf)) != -1) {
            total += n;
            if (total > maxBytes) {
                return null;
            }
            out.write(buf, 0, n);
        }
        return out.toByteArray();
    }

    private static boolean isLoopbackHost(String host) {
        if (host == null || host.isBlank()) {
            return false;
        }
        String h = host.trim().toLowerCase(Locale.ROOT);
        if (h.startsWith("[")) {
            int end = h.indexOf(']');
            return end > 0 && h.substring(0, end + 1).equals("[::1]");
        }
        int colon = h.indexOf(':');
        String name = colon >= 0 ? h.substring(0, colon) : h;
        return "127.0.0.1".equals(name) || "localhost".equals(name);
    }

    private static boolean isAllowedOrigin(String origin, int boundPort) {
        String o = origin.trim().toLowerCase(Locale.ROOT);
        return o.equals("http://127.0.0.1:" + boundPort)
                || o.equals("http://localhost:" + boundPort)
                || o.equals("http://[::1]:" + boundPort);
    }

    private static void sendJson(HttpExchange ex, int status, String json) throws IOException {
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        ex.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
        ex.getResponseHeaders().set("Cache-Control", "no-store");
        ex.getResponseHeaders().set("X-Content-Type-Options", "nosniff");
        ex.sendResponseHeaders(status, bytes.length);
        try (OutputStream os = ex.getResponseBody()) {
            os.write(bytes);
        }
    }

    private static void sendError(HttpExchange ex, ErrorCode code, String message, String path, List<Diagnostic> diagnostics)
            throws IOException {
        if (code.httpStatus() == 503) {
            ex.getResponseHeaders().set("Retry-After", "1");
        }
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("code", code.name());
        body.put("message", message == null ? code.name() : message);
        body.put("path", path == null ? "" : path);
        body.put("diagnostics", diagnostics == null ? List.of() : diagnostics);
        sendJson(ex, code.httpStatus(), StrictJson.stringify(body));
    }
}
