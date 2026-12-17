package pk.edu.imdad.agent;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumMap;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.Future;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import pk.edu.imdad.idrl.ExecutionGate;
import pk.edu.imdad.model.Binding;
import pk.edu.imdad.model.Candidate;
import pk.edu.imdad.model.CanonicalHash;
import pk.edu.imdad.model.Capability;
import pk.edu.imdad.model.CaseSnapshot;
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
import pk.edu.imdad.model.ModelPreconditions;
import pk.edu.imdad.model.Pin;
import pk.edu.imdad.model.Receipt;
import pk.edu.imdad.model.StrictJson;
import pk.edu.imdad.model.Tag;
import pk.edu.imdad.model.Trace;
import pk.edu.imdad.model.WorldView;
import pk.edu.imdad.model.ZoneGraphView;
import pk.edu.imdad.model.ports.Coordinator;
import pk.edu.imdad.model.ports.Evaluator;
import pk.edu.imdad.sim.RecursiveRouter;
import pk.edu.imdad.sim.WorldFixtures;
import pk.edu.imdad.sim.ZoneGraph;
import pk.edu.imdad.state.DispatchState;
import pk.edu.imdad.state.EventJournal;
import pk.edu.imdad.state.PolicyCatalog;

/**
 * Single-writer simulation coordinator processing serialized commands over a bounded queue
 * while executing per-case triage and candidate routing across a fixed worker pool.
 */
public final class SimulationCoordinator implements Coordinator, AutoCloseable {
    /** Maximum pending commands in the bounded submission queue. */
    public static final int COMMAND_QUEUE_CAPACITY = 512;
    /** Maximum open cases evaluated per cycle. */
    public static final int MAX_OPEN_CASES = 200;
    /** Maximum jobs in the worker pool queue. */
    public static final int WORKER_QUEUE_CAPACITY = 200;
    /** Default evaluator worker pool size. */
    public static final int DEFAULT_WORKERS = 4;
    /** Barrier timeout per cycle in milliseconds. */
    public static final long BARRIER_TIMEOUT_MS = 5_000L;

    private sealed interface Command {
        CompletableFuture<?> future();
    }

    private record EventCommand(EventEnvelope event, CompletableFuture<Receipt> future) implements Command {
    }

    private record BatchCommand(String runId, String batchEventId, List<EventEnvelope> events, CompletableFuture<Receipt> future) implements Command {
    }

    private record PolicyReplaceCommand(CompiledPolicy policy, String expectedHash, String runId, String eventId, CompletableFuture<Receipt> future) implements Command {
    }

    private record ResetCommand(String currentRunId, String newRunId, String fixtureName, CompiledPolicy defaultPolicy, CompletableFuture<WorldView> future) implements Command {
    }

    private record ScenarioCommand(String runId, String eventId, String scenarioName, CompletableFuture<Receipt> future) implements Command {
    }

    private record ExportJournalCommand(CompletableFuture<String> future) implements Command {
    }

    private record WorkerEvalResult(
            String caseId,
            Decision decision,
            ExecutionGate.GateOutcome gate,
            Map<Capability, List<Candidate>> candidates,
            int highestResourcePriority
    ) {
    }

    private final BlockingQueue<Command> queue = new ArrayBlockingQueue<>(COMMAND_QUEUE_CAPACITY);
    private final ThreadPoolExecutor workerPool;
    private final Thread coordinatorThread;
    private final long barrierTimeoutMs;
    private final int workerCount;
    private final TriageAgent triageAgent;
    private final AllocationAgent allocationAgent;
    private final AtomicReference<WorldView> publishedView = new AtomicReference<>();

    private volatile boolean accepting = true;
    private volatile boolean shutdownRequested = false;

    // Owned exclusively by coordinatorThread after construction
    private String runId;
    private String fixtureName;
    private ZoneGraph zoneGraph;
    private DispatchState state;
    private PolicyCatalog catalog;
    private EventJournal journal;

    /**
     * Creates and starts a coordinator with the default 4-worker pool.
     *
     * @param runId initial run ID
     * @param fixture initial world fixture
     * @param initialPolicy initial compiled policy
     * @param evaluator stateless policy evaluator
     */
    public SimulationCoordinator(
            String runId,
            WorldFixtures.Fixture fixture,
            CompiledPolicy initialPolicy,
            Evaluator evaluator
    ) {
        this(runId, fixture, initialPolicy, evaluator, DEFAULT_WORKERS, BARRIER_TIMEOUT_MS);
    }

    /**
     * Creates and starts a coordinator with configurable worker count and barrier timeout.
     *
     * @param runId initial run ID
     * @param fixture initial world fixture
     * @param initialPolicy initial compiled policy
     * @param evaluator stateless policy evaluator
     * @param workerCount number of worker threads (1..16)
     * @param barrierTimeoutMs barrier timeout in milliseconds
     */
    public SimulationCoordinator(
            String runId,
            WorldFixtures.Fixture fixture,
            CompiledPolicy initialPolicy,
            Evaluator evaluator,
            int workerCount,
            long barrierTimeoutMs
    ) {
        ModelPreconditions.requireId(runId, "runId");
        Objects.requireNonNull(fixture, "fixture");
        Objects.requireNonNull(initialPolicy, "initialPolicy");
        Objects.requireNonNull(evaluator, "evaluator");
        if (workerCount < 1 || workerCount > 16) {
            throw new IllegalArgumentException("workerCount must be in 1..16");
        }
        if (barrierTimeoutMs < 10) {
            throw new IllegalArgumentException("barrierTimeoutMs must be >= 10");
        }

        this.runId = runId;
        this.fixtureName = fixture.name();
        this.zoneGraph = fixture.graph().copy();
        this.catalog = new PolicyCatalog(initialPolicy);
        this.journal = new EventJournal(runId, initialPolicy.hash());
        this.barrierTimeoutMs = barrierTimeoutMs;
        this.workerCount = workerCount;
        this.triageAgent = new TriageAgent(evaluator);
        this.allocationAgent = new AllocationAgent(new RecursiveRouter());

        AtomicInteger workerSeq = new AtomicInteger(1);
        this.workerPool = new ThreadPoolExecutor(
                workerCount,
                workerCount,
                0L,
                TimeUnit.MILLISECONDS,
                new ArrayBlockingQueue<>(WORKER_QUEUE_CAPACITY),
                r -> {
                    Thread t = new Thread(r, "imdad-eval-worker-" + workerSeq.getAndIncrement());
                    t.setDaemon(true);
                    return t;
                }
        );

        // Bind initial DispatchState ownership to the coordinator thread via handshake
        CompletableFuture<Void> ready = new CompletableFuture<>();
        this.coordinatorThread = new Thread(() -> {
            try {
                this.state = new DispatchState(fixture.units());
                this.publishedView.set(buildWorldView(state, catalog, journal, List.of()));
                ready.complete(null);
                runLoop();
            } catch (Throwable t) {
                ready.completeExceptionally(t);
            }
        }, "imdad-coordinator");
        this.coordinatorThread.start();
        ready.join();
    }

    /**
     * Returns configured evaluator worker count.
     * @return worker count
     */
    public int workerCount() {
        return workerCount;
    }

    /**
     * Submits a single validated command event to the coordinator queue and awaits its commit receipt.
     *
     * @param event validated command envelope
     * @return commit or idempotent replay receipt
     */
    @Override
    public Receipt submit(EventEnvelope event) {
        Objects.requireNonNull(event, "event");
        CompletableFuture<Receipt> future = new CompletableFuture<>();
        enqueue(new EventCommand(event, future));
        return await(future);
    }

    /**
     * Submits an ordered batch of events executed atomically as one planning cycle.
     *
     * @param runId active run identifier
     * @param batchEventId unique batch identifier
     * @param events ordered child events ({@code facts}, {@code pin}, {@code availability} only)
     * @return commit receipt for the entire batch
     */
    @Override
    public Receipt submitBatch(String runId, String batchEventId, List<EventEnvelope> events) {
        ModelPreconditions.requireId(runId, "runId");
        ModelPreconditions.requireId(batchEventId, "eventId");
        Objects.requireNonNull(events, "events");
        CompletableFuture<Receipt> future = new CompletableFuture<>();
        enqueue(new BatchCommand(runId, batchEventId, List.copyOf(events), future));
        return await(future);
    }

    /**
     * Returns the latest atomically published immutable world snapshot.
     *
     * @return immutable {@link WorldView}
     */
    @Override
    public WorldView snapshot() {
        return publishedView.get();
    }

    /**
     * Atomically replaces the active policy if {@code expectedHash} matches the current policy hash.
     *
     * @param policy compiled replacement policy
     * @param expectedHash expected current policy SHA-256 hex digest
     * @return commit receipt for the policy activation
     */
    @Override
    public Receipt replace(CompiledPolicy policy, String expectedHash) {
        WorldView current = snapshot();
        String syntheticId = "pol-" + CanonicalHash.sha256Hex(policy.hash() + ":" + current.seq()).substring(0, 12);
        return replace(policy, expectedHash, current.runId(), syntheticId);
    }

    /**
     * Atomically replaces the active policy under an explicit {@code (runId, eventId)} idempotency key.
     *
     * @param policy compiled replacement policy
     * @param expectedHash expected current policy SHA-256 hex digest
     * @param runId active run identifier
     * @param eventId unique activation event identifier
     * @return commit or idempotent replay receipt
     */
    @Override
    public Receipt replace(CompiledPolicy policy, String expectedHash, String runId, String eventId) {
        Objects.requireNonNull(policy, "policy");
        ModelPreconditions.requireSha256Hex(expectedHash, "expectedHash");
        ModelPreconditions.requireId(runId, "runId");
        ModelPreconditions.requireId(eventId, "eventId");
        CompletableFuture<Receipt> future = new CompletableFuture<>();
        enqueue(new PolicyReplaceCommand(policy, expectedHash, runId, eventId, future));
        return await(future);
    }

    /**
     * Resets the simulation to a clean world with a new unique run ID and default policy.
     *
     * @param currentRunId expected active run ID
     * @param newRunId new unique run ID
     * @param fixtureName {@code demo} or {@code stress}
     * @param defaultPolicy compiled default policy
     * @return updated world snapshot
     */
    public WorldView reset(String currentRunId, String newRunId, String fixtureName, CompiledPolicy defaultPolicy) {
        ModelPreconditions.requireId(currentRunId, "currentRunId");
        ModelPreconditions.requireId(newRunId, "newRunId");
        Objects.requireNonNull(fixtureName, "fixture");
        Objects.requireNonNull(defaultPolicy, "defaultPolicy");
        CompletableFuture<WorldView> future = new CompletableFuture<>();
        enqueue(new ResetCommand(currentRunId, newRunId, fixtureName, defaultPolicy, future));
        return await(future);
    }

    /**
     * Executes one of the built-in deterministic scenarios ({@code compound}, {@code threshold}, {@code contention}).
     *
     * @param runId active run ID
     * @param eventId unique event ID
     * @param scenarioName scenario name
     * @return commit receipt
     */
    public Receipt runScenario(String runId, String eventId, String scenarioName) {
        ModelPreconditions.requireId(runId, "runId");
        ModelPreconditions.requireId(eventId, "eventId");
        Objects.requireNonNull(scenarioName, "name");
        CompletableFuture<Receipt> future = new CompletableFuture<>();
        enqueue(new ScenarioCommand(runId, eventId, scenarioName, future));
        return await(future);
    }

    /**
     * Exports the current run journal as JSONL text for replay.
     *
     * @return JSONL journal content
     */
    public String exportJournalJsonl() {
        CompletableFuture<String> future = new CompletableFuture<>();
        enqueue(new ExportJournalCommand(future));
        return await(future);
    }

    private void enqueue(Command cmd) {
        if (!accepting) {
            throw new DomainException(ErrorCode.CAPACITY_EXCEEDED, "Coordinator is shutting down", "");
        }
        if (!queue.offer(cmd)) {
            throw new DomainException(ErrorCode.CAPACITY_EXCEEDED,
                    "Coordinator command queue full (" + COMMAND_QUEUE_CAPACITY + ")", "");
        }
    }

    private static <T> T await(CompletableFuture<T> future) {
        try {
            return future.join();
        } catch (CompletionException ex) {
            Throwable cause = ex.getCause();
            if (cause instanceof DomainException de) {
                throw de;
            }
            if (cause instanceof RuntimeException re) {
                throw re;
            }
            throw new DomainException(ErrorCode.INTERNAL_ERROR, "Coordinator execution error", "");
        }
    }

    private void runLoop() {
        while (!shutdownRequested || !queue.isEmpty()) {
            try {
                Command cmd = shutdownRequested ? queue.poll() : queue.poll(100, TimeUnit.MILLISECONDS);
                if (cmd == null) {
                    continue;
                }
                dispatchCommand(cmd);
            } catch (InterruptedException ignored) {
                if (shutdownRequested && queue.isEmpty()) {
                    break;
                }
            }
        }
    }

    private void dispatchCommand(Command cmd) {
        try {
            switch (cmd) {
                case EventCommand ec -> ec.future().complete(handleSingleEvent(ec.event()));
                case BatchCommand bc -> bc.future().complete(handleBatch(bc.runId(), bc.batchEventId(), bc.events()));
                case PolicyReplaceCommand pc -> pc.future().complete(handlePolicyReplace(pc));
                case ResetCommand rc -> rc.future().complete(handleReset(rc));
                case ScenarioCommand sc -> sc.future().complete(handleScenario(sc));
                case ExportJournalCommand ej -> ej.future().complete(buildJournalJsonl());
            }
        } catch (Throwable t) {
            cmd.future().completeExceptionally(t);
        }
    }

    private Receipt handleSingleEvent(EventEnvelope event) {
        // Idempotency check BEFORE generation/hash checks on retries
        Receipt replay = journal.findIdempotent(event.runId(), event.eventId(), event.canonicalPayloadHash());
        if (replay != null) {
            return replay;
        }

        DispatchState candState = state.copyForCurrentThread();
        PolicyCatalog candCatalog = catalog.copy();
        EventJournal candJournal = journal.copy();
        long cycleId = candState.beginCycle();

        List<Trace> preTraces = new ArrayList<>();
        Set<String> touchedCases = new HashSet<>();
        boolean isTick = event.type() == EventType.TICK;
        boolean skipTickReplan = false;

        switch (event.type()) {
            case FACTS -> {
                var p = (EventPayload.FactsPayload) event.data();
                candState.applyFacts(event.caseId(), event.revision(), p.facts(), MAX_OPEN_CASES);
                touchedCases.add(event.caseId());
            }
            case PIN -> {
                var p = (EventPayload.PinPayload) event.data();
                if (!zoneGraph.containsZone(p.pin().zoneId())) {
                    throw new DomainException(ErrorCode.VALIDATION_ERROR, "Unknown zoneId: " + p.pin().zoneId(), "data.zoneId");
                }
                candState.applyPin(event.caseId(), p.pin());
                touchedCases.add(event.caseId());
            }
            case AVAILABILITY -> {
                var p = (EventPayload.AvailabilityPayload) event.data();
                Binding lost = candState.applyAvailability(p.unitId(), p.serviceable());
                if (lost != null) {
                    touchedCases.add(lost.caseId());
                    preTraces.add(new Trace(
                            candState.seq(), event.eventId(), lost.caseId(), cycleId, null,
                            candCatalog.active().hash(), List.of(), List.of(),
                            List.of("UNIT_LOST:" + p.unitId()), List.of(),
                            p.unitId(), null, candState.now()
                    ));
                }
                // Wake waiting/partial cases
                for (CaseSnapshot cs : candState.caseSnapshots()) {
                    if (cs.phase().name().equals("WAITING") || cs.phase().name().equals("PARTIAL")) {
                        touchedCases.add(cs.caseId());
                    }
                }
            }
            case TICK -> {
                var p = (EventPayload.TickPayload) event.data();
                var outcomes = candState.advanceClock(p.seconds(), EscalationAgent.SHORTAGE_ESCALATION_SECONDS);
                for (var out : outcomes) {
                    touchedCases.add(out.caseId());
                    preTraces.add(new Trace(
                            candState.seq(), event.eventId(), out.caseId(), cycleId, null,
                            candCatalog.active().hash(), List.of(), List.of(),
                            List.of(out.kind()), List.of(),
                            out.unitId(), null, out.logicalTime()
                    ));
                }
                // Tick expires holds and marks PAUSED; never immediately reacquire on pure tick
                skipTickReplan = true;
            }
            case APPROVE -> {
                var p = (EventPayload.ApprovePayload) event.data();
                Binding approved = candState.applyApprove(event.caseId(), p.bindingId(), p.expectedGeneration(), candCatalog.active().hash());
                touchedCases.add(event.caseId());
                preTraces.add(new Trace(
                        candState.seq(), event.eventId(), event.caseId(), cycleId, approved.factsRevision(),
                        candCatalog.active().hash(), List.of(), List.of("APPROVE:" + approved.id()),
                        List.of("ASSIGNED:" + approved.unitId()), List.of(),
                        null, approved.unitId(), candState.now()
                ));
            }
            case CLOSE -> {
                var p = (EventPayload.ClosePayload) event.data();
                List<String> released = candState.applyClose(event.caseId(), p.reason());
                touchedCases.add(event.caseId());
                preTraces.add(new Trace(
                        candState.seq(), event.eventId(), event.caseId(), cycleId, null,
                        candCatalog.active().hash(), List.of(), List.of("CLOSE:" + p.reason().wire()),
                        List.of("CLOSED", "RELEASED:" + String.join(",", released)), List.of(),
                        released.isEmpty() ? null : released.get(0), null, candState.now()
                ));
            }
            case RETRY -> {
                candState.applyRetry(event.caseId());
                touchedCases.add(event.caseId());
            }
        }

        List<Trace> allTraces = new ArrayList<>(preTraces);
        List<String> pendingOrder = List.of();
        if (!skipTickReplan) {
            pendingOrder = runPlanningCycle(candState, candCatalog, event.eventId(), cycleId, allTraces, touchedCases);
        } else {
            pendingOrder = computePendingOrder(candState, candCatalog.active(), Map.of());
            if (allTraces.isEmpty()) {
                allTraces.add(new Trace(
                        candState.seq(), event.eventId(), null, cycleId, null,
                        candCatalog.active().hash(), List.of(), List.of(),
                        List.of("TICK:" + candState.now()), List.of(), null, null, candState.now()
                ));
            }
        }

        List<String> changedCases = touchedCases.stream().sorted().toList();
        Receipt receipt = new Receipt(
                runId, event.eventId(), candState.seq(), event.type().wire(),
                changedCases, candCatalog.active().hash(), candState.now(), false
        );

        WorldView newView = buildWorldView(candState, candCatalog, candJournal, pendingOrder);
        String cycleDigest = CanonicalHash.sha256Hex(canonicalWorldJson(newView));
        candJournal.recordCommit(receipt, event.canonicalPayloadHash(), allTraces,
                new EventJournal.CommittedCommand(candState.seq(), "event", serializeEnvelopeForJournal(event), cycleDigest));

        // Publish refreshed view including latest traces
        WorldView published = buildWorldView(candState, candCatalog, candJournal, pendingOrder);
        this.state = candState;
        this.catalog = candCatalog;
        this.journal = candJournal;
        this.publishedView.set(published);
        return receipt;
    }

    private Receipt handleBatch(String reqRunId, String batchEventId, List<EventEnvelope> events) {
        if (events.isEmpty() || events.size() > 200) {
            throw new DomainException(ErrorCode.VALIDATION_ERROR, "Batch requires 1..200 events", "events");
        }
        Set<String> childIds = new HashSet<>();
        for (EventEnvelope child : events) {
            if (!reqRunId.equals(child.runId())) {
                throw new DomainException(ErrorCode.STALE_RUN, "Child event runId mismatch", "events");
            }
            if (child.type() != EventType.FACTS && child.type() != EventType.PIN && child.type() != EventType.AVAILABILITY) {
                throw new DomainException(ErrorCode.VALIDATION_ERROR,
                        "Batch only permits facts, pin, and availability events", "events");
            }
            if (!childIds.add(child.eventId())) {
                throw new DomainException(ErrorCode.VALIDATION_ERROR,
                        "Duplicate child eventId inside batch: " + child.eventId(), "events");
            }
        }

        String batchHash = CanonicalHash.sha256Hex(StrictJson.canonicalStringify(
                events.stream().map(EventEnvelope::canonicalPayloadHash).toList()));
        Receipt replay = journal.findIdempotent(reqRunId, batchEventId, batchHash);
        if (replay != null) {
            return replay;
        }

        DispatchState candState = state.copyForCurrentThread();
        PolicyCatalog candCatalog = catalog.copy();
        EventJournal candJournal = journal.copy();
        long cycleId = candState.beginCycle();

        List<Trace> allTraces = new ArrayList<>();
        Set<String> touchedCases = new HashSet<>();

        for (EventEnvelope child : events) {
            switch (child.type()) {
                case FACTS -> {
                    var p = (EventPayload.FactsPayload) child.data();
                    candState.applyFacts(child.caseId(), child.revision(), p.facts(), MAX_OPEN_CASES);
                    touchedCases.add(child.caseId());
                }
                case PIN -> {
                    var p = (EventPayload.PinPayload) child.data();
                    if (!zoneGraph.containsZone(p.pin().zoneId())) {
                        throw new DomainException(ErrorCode.VALIDATION_ERROR, "Unknown zoneId: " + p.pin().zoneId(), "data.zoneId");
                    }
                    candState.applyPin(child.caseId(), p.pin());
                    touchedCases.add(child.caseId());
                }
                case AVAILABILITY -> {
                    var p = (EventPayload.AvailabilityPayload) child.data();
                    Binding lost = candState.applyAvailability(p.unitId(), p.serviceable());
                    if (lost != null) {
                        touchedCases.add(lost.caseId());
                        allTraces.add(new Trace(
                                candState.seq(), batchEventId + ":" + child.eventId(), lost.caseId(), cycleId, null,
                                candCatalog.active().hash(), List.of(), List.of(),
                                List.of("UNIT_LOST:" + p.unitId()), List.of(),
                                p.unitId(), null, candState.now()
                        ));
                    }
                }
                default -> throw new IllegalStateException("Unexpected batch event type");
            }
        }

        List<String> pendingOrder = runPlanningCycle(candState, candCatalog, batchEventId, cycleId, allTraces, touchedCases);
        List<String> changedCases = touchedCases.stream().sorted().toList();
        Receipt receipt = new Receipt(
                runId, batchEventId, candState.seq(), "batch",
                changedCases, candCatalog.active().hash(), candState.now(), false
        );

        WorldView preView = buildWorldView(candState, candCatalog, candJournal, pendingOrder);
        String cycleDigest = CanonicalHash.sha256Hex(canonicalWorldJson(preView));
        List<String> childJsons = events.stream().map(SimulationCoordinator::serializeEnvelopeForJournal).toList();
        Map<String, Object> batchRecord = new LinkedHashMap<>();
        batchRecord.put("runId", reqRunId);
        batchRecord.put("eventId", batchEventId);
        batchRecord.put("events", childJsons);

        candJournal.recordCommit(receipt, batchHash, allTraces,
                new EventJournal.CommittedCommand(candState.seq(), "batch", StrictJson.stringify(batchRecord), cycleDigest));

        WorldView published = buildWorldView(candState, candCatalog, candJournal, pendingOrder);
        this.state = candState;
        this.catalog = candCatalog;
        this.journal = candJournal;
        this.publishedView.set(published);
        return receipt;
    }

    private Receipt handlePolicyReplace(PolicyReplaceCommand pc) {
        String payloadHash = CanonicalHash.sha256Hex(pc.policy().hash() + ":" + pc.expectedHash());
        Receipt replay = journal.findIdempotent(pc.runId(), pc.eventId(), payloadHash);
        if (replay != null) {
            return replay;
        }

        DispatchState candState = state.copyForCurrentThread();
        PolicyCatalog candCatalog = catalog.copy();
        EventJournal candJournal = journal.copy();
        long cycleId = candState.beginCycle();

        boolean changed = candCatalog.activate(pc.policy(), pc.expectedHash());
        candJournal.registerPolicyHash(pc.policy().hash());

        Set<String> touched = new HashSet<>();
        List<Trace> allTraces = new ArrayList<>();
        List<String> pendingOrder;
        if (changed) {
            touched.addAll(candState.releaseAllHeldBindings());
            for (CaseSnapshot cs : candState.caseSnapshots()) {
                if (!cs.phase().name().equals("CLOSED")) {
                    touched.add(cs.caseId());
                }
            }
            allTraces.add(new Trace(
                    candState.seq(), pc.eventId(), null, cycleId, null,
                    candCatalog.active().hash(), List.of(), List.of("POLICY_ACTIVATE"),
                    List.of("POLICY_HASH:" + candCatalog.active().hash()), List.of(),
                    null, null, candState.now()
            ));
            pendingOrder = runPlanningCycle(candState, candCatalog, pc.eventId(), cycleId, allTraces, touched);
        } else {
            pendingOrder = computePendingOrder(candState, candCatalog.active(), Map.of());
            allTraces.add(new Trace(
                    candState.seq(), pc.eventId(), null, cycleId, null,
                    candCatalog.active().hash(), List.of(), List.of("POLICY_NOOP"),
                    List.of(), List.of(), null, null, candState.now()
            ));
        }

        List<String> changedCases = touched.stream().sorted().toList();
        Receipt receipt = new Receipt(
                runId, pc.eventId(), candState.seq(), "policy_activate",
                changedCases, candCatalog.active().hash(), candState.now(), false
        );

        WorldView preView = buildWorldView(candState, candCatalog, candJournal, pendingOrder);
        String cycleDigest = CanonicalHash.sha256Hex(canonicalWorldJson(preView));
        Map<String, Object> cmdObj = new LinkedHashMap<>();
        cmdObj.put("runId", pc.runId());
        cmdObj.put("eventId", pc.eventId());
        cmdObj.put("expectedHash", pc.expectedHash());
        cmdObj.put("source", pc.policy().normalizedSource());
        cmdObj.put("hash", pc.policy().hash());

        candJournal.recordCommit(receipt, payloadHash, allTraces,
                new EventJournal.CommittedCommand(candState.seq(), "policy_activate", StrictJson.stringify(cmdObj), cycleDigest));

        WorldView published = buildWorldView(candState, candCatalog, candJournal, pendingOrder);
        this.state = candState;
        this.catalog = candCatalog;
        this.journal = candJournal;
        this.publishedView.set(published);
        return receipt;
    }

    private WorldView handleReset(ResetCommand rc) {
        if (!this.runId.equals(rc.currentRunId())) {
            throw new DomainException(ErrorCode.STALE_RUN,
                    "currentRunId '" + rc.currentRunId() + "' does not match active '" + this.runId + "'",
                    "currentRunId");
        }
        if (rc.currentRunId().equals(rc.newRunId())) {
            throw new DomainException(ErrorCode.VALIDATION_ERROR, "newRunId must differ from currentRunId", "newRunId");
        }
        WorldFixtures.Fixture fix = switch (rc.fixtureName()) {
            case "demo" -> WorldFixtures.demo();
            case "stress" -> WorldFixtures.stress();
            default -> throw new DomainException(ErrorCode.VALIDATION_ERROR, "fixture must be 'demo' or 'stress'", "fixture");
        };

        this.runId = rc.newRunId();
        this.fixtureName = fix.name();
        this.zoneGraph = fix.graph().copy();
        this.state = new DispatchState(fix.units());
        this.catalog = new PolicyCatalog(rc.defaultPolicy());
        this.journal = new EventJournal(rc.newRunId(), rc.defaultPolicy().hash());
        WorldView fresh = buildWorldView(state, catalog, journal, List.of());
        this.publishedView.set(fresh);
        return fresh;
    }

    private Receipt handleScenario(ScenarioCommand sc) {
        return switch (sc.scenarioName()) {
            case "compound" -> {
                Facts f = new Facts(
                        Set.of(Tag.CRASH, Tag.FIRE),
                        Map.of(Hazard.INJURY, HazardStatus.UNKNOWN, Hazard.FIRE, HazardStatus.REPORTED, Hazard.TRAPPED, HazardStatus.REPORTED),
                        null, null,
                        Set.of("tags.crash", "tags.fire", "hazards.fire", "hazards.trapped"),
                        Set.of()
                );
                var payload = new EventPayload.FactsPayload(f);
                String hash = StrictJson.computeEnvelopePayloadHash(EventType.FACTS, "C1", 1L, payload);
                yield handleSingleEvent(new EventEnvelope(sc.runId(), sc.eventId(), EventType.FACTS, "C1", 1L, payload, hash));
            }
            case "threshold" -> {
                Facts f = new Facts(
                        Set.of(Tag.CRASH),
                        Map.of(Hazard.INJURY, HazardStatus.REPORTED, Hazard.FIRE, HazardStatus.UNKNOWN, Hazard.TRAPPED, HazardStatus.UNKNOWN),
                        2, "Murree Road",
                        Set.of("tags.crash", "hazards.injury", "affected", "place_text"),
                        Set.of()
                );
                var p1 = new EventPayload.FactsPayload(f);
                var e1 = new EventEnvelope(sc.runId(), sc.eventId() + "-1", EventType.FACTS, "C1", 1L, p1,
                        StrictJson.computeEnvelopePayloadHash(EventType.FACTS, "C1", 1L, p1));
                var p2 = new EventPayload.PinPayload(new Pin("RWP", 73.06, 33.61, true));
                var e2 = new EventEnvelope(sc.runId(), sc.eventId() + "-2", EventType.PIN, "C1", null, p2,
                        StrictJson.computeEnvelopePayloadHash(EventType.PIN, "C1", null, p2));
                yield handleBatch(sc.runId(), sc.eventId(), List.of(e1, e2));
            }
            case "contention" -> {
                if (!state.caseSnapshots().isEmpty()) {
                    throw new DomainException(ErrorCode.ASSIGNMENT_CONFLICT,
                            "Contention scenario requires a fresh world with zero existing cases", "name");
                }
                List<EventEnvelope> batch = new ArrayList<>(200);
                Facts f = new Facts(
                        Set.of(Tag.CRASH),
                        Map.of(Hazard.INJURY, HazardStatus.UNKNOWN, Hazard.FIRE, HazardStatus.UNKNOWN, Hazard.TRAPPED, HazardStatus.UNKNOWN),
                        1, null,
                        Set.of("tags.crash", "affected"),
                        Set.of()
                );
                Pin pin = new Pin("RWP", 73.06, 33.61, true);
                for (int i = 1; i <= 100; i++) {
                    String cid = String.format("C%03d", i);
                    var fp = new EventPayload.FactsPayload(f);
                    batch.add(new EventEnvelope(sc.runId(), sc.eventId() + "-f" + i, EventType.FACTS, cid, 1L, fp,
                            StrictJson.computeEnvelopePayloadHash(EventType.FACTS, cid, 1L, fp)));
                    var pp = new EventPayload.PinPayload(pin);
                    batch.add(new EventEnvelope(sc.runId(), sc.eventId() + "-p" + i, EventType.PIN, cid, null, pp,
                            StrictJson.computeEnvelopePayloadHash(EventType.PIN, cid, null, pp)));
                }
                yield handleBatch(sc.runId(), sc.eventId(), batch);
            }
            default -> throw new DomainException(ErrorCode.VALIDATION_ERROR,
                    "Unknown scenario '" + sc.scenarioName() + "' (expected compound, threshold, or contention)", "name");
        };
    }

    private List<String> runPlanningCycle(
            DispatchState candState,
            PolicyCatalog candCatalog,
            String eventId,
            long cycleId,
            List<Trace> outTraces,
            Set<String> touchedCases
    ) {
        List<CaseSnapshot> allCases = candState.caseSnapshots();
        List<CaseSnapshot> openCases = allCases.stream()
                .filter(c -> !c.phase().name().equals("CLOSED"))
                .toList();
        if (openCases.isEmpty()) {
            return List.of();
        }
        if (openCases.size() > MAX_OPEN_CASES) {
            throw new DomainException(ErrorCode.CAPACITY_EXCEEDED,
                    "Open cases exceed limit of " + MAX_OPEN_CASES, "cases");
        }

        CompiledPolicy activePolicy = candCatalog.active();
        ZoneGraphView graphView = zoneGraph.snapshot();
        WorldView evalSnapshot = buildWorldView(candState, candCatalog, candJournalEmptyView(), List.of());

        List<Future<WorkerEvalResult>> futures = new ArrayList<>(openCases.size());
        try {
            for (CaseSnapshot cs : openCases) {
                futures.add(workerPool.submit(() -> evaluateSingleCase(cs, activePolicy, graphView, evalSnapshot)));
            }
        } catch (RejectedExecutionException rex) {
            cancelAll(futures);
            throw new DomainException(ErrorCode.CAPACITY_EXCEEDED, "Evaluator worker pool queue full", "");
        }

        Map<String, WorkerEvalResult> evalMap = new HashMap<>(openCases.size());
        long deadlineNanos = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(barrierTimeoutMs);
        try {
            for (Future<WorkerEvalResult> fut : futures) {
                long remainingNanos = Math.max(1L, deadlineNanos - System.nanoTime());
                WorkerEvalResult res = fut.get(remainingNanos, TimeUnit.NANOSECONDS);
                evalMap.put(res.caseId(), res);
            }
        } catch (TimeoutException tex) {
            cancelAll(futures);
            throw new DomainException(ErrorCode.CYCLE_TIMEOUT, "Worker pool barrier timed out after " + barrierTimeoutMs + " ms", "");
        } catch (Exception ex) {
            cancelAll(futures);
            Throwable cause = ex.getCause();
            if (cause instanceof DomainException de) {
                throw de;
            }
            throw new DomainException(ErrorCode.CYCLE_TIMEOUT, "Worker evaluation failed: " + ex.getMessage(), "");
        }

        // Serial deterministic reduction
        for (CaseSnapshot cs : openCases) {
            WorkerEvalResult res = evalMap.get(cs.caseId());
            boolean manualTriggered = candState.recordEvaluation(
                    cs.caseId(),
                    res.decision(),
                    res.gate().policyConflict(),
                    res.gate().rejectionReason(),
                    res.candidates()
            );
            if (manualTriggered) {
                touchedCases.add(cs.caseId());
                outTraces.add(new Trace(
                        candState.seq(), eventId, cs.caseId(), cycleId, cs.revision(),
                        activePolicy.hash(), res.decision().rules(), List.of(),
                        List.of("MANUAL_REVIEW"), List.of(res.gate().rejectionReason() == null ? "PLAN_CONFLICT" : res.gate().rejectionReason()),
                        null, null, candState.now()
                ));
            }
        }

        List<String> orderedIds = computePendingOrder(candState, activePolicy, evalMap);
        int bindingOrdinal = 0;

        for (String cid : orderedIds) {
            WorkerEvalResult res = evalMap.get(cid);
            if (res == null) {
                continue;
            }
            if (res.gate().policyConflict()) {
                candState.updateShortageState(cid, List.of());
                if (touchedCases.contains(cid)) {
                    outTraces.add(new Trace(
                            candState.seq(), eventId, cid, cycleId, res.decision().factsRevision(),
                            activePolicy.hash(), res.decision().rules(),
                            res.decision().resources().stream().map(c -> "DISPATCH:" + c.wire()).toList(),
                            List.of(), List.of(res.gate().rejectionReason()),
                            null, null, candState.now()
                    ));
                }
                continue;
            }

            if (!candState.canAcquireNewClaims(cid) || !res.gate().allowHold()) {
                List<Capability> unmetGate = res.decision().resources().stream()
                        .filter(cap -> !candState.isCapabilityCovered(cid, cap))
                        .toList();
                candState.updateShortageState(cid, List.of());
                if (touchedCases.contains(cid)) {
                    List<String> rejected = res.gate().rejectionReason() != null
                            ? List.of(res.gate().rejectionReason()) : List.of();
                    outTraces.add(new Trace(
                            candState.seq(), eventId, cid, cycleId, res.decision().factsRevision(),
                            activePolicy.hash(), res.decision().rules(),
                            res.decision().resources().stream().map(c -> "DISPATCH:" + c.wire()).toList(),
                            List.of(), rejected, null, null, candState.now()
                    ));
                }
                continue;
            }

            List<String> changes = new ArrayList<>();
            List<String> rejected = new ArrayList<>();
            List<Capability> missing = new ArrayList<>();
            String lastNewUnit = null;

            for (Capability cap : res.gate().permittedCapabilities()) {
                if (candState.isCapabilityCovered(cid, cap)) {
                    continue;
                }
                List<Candidate> cands = res.candidates().getOrDefault(cap, List.of());
                Binding won = null;
                for (Candidate cand : cands) {
                    if (!cand.eligible()) {
                        continue;
                    }
                    String bid = "B-" + cycleId + "-" + (++bindingOrdinal);
                    won = candState.tryCreateHold(bid, cid, cand.unitId(), cap, cand.etaSeconds(), MonitorAgent.HOLD_TTL_SECONDS);
                    if (won != null) {
                        changes.add("HOLD:" + won.unitId() + ":" + cap.wire());
                        lastNewUnit = won.unitId();
                        touchedCases.add(cid);
                        break;
                    }
                }
                if (won == null) {
                    missing.add(cap);
                    rejected.add("NO_AVAILABLE_UNIT:" + cap.wire());
                }
            }
            candState.updateShortageState(cid, missing);

            if (touchedCases.contains(cid) || !changes.isEmpty()) {
                outTraces.add(new Trace(
                        candState.seq(), eventId, cid, cycleId, res.decision().factsRevision(),
                        activePolicy.hash(), res.decision().rules(),
                        res.decision().resources().stream().map(c -> "DISPATCH:" + c.wire()).toList(),
                        changes, rejected, null, lastNewUnit, candState.now()
                ));
            }
        }

        return orderedIds;
    }

    private WorkerEvalResult evaluateSingleCase(
            CaseSnapshot cs,
            CompiledPolicy policy,
            ZoneGraphView graphView,
            WorldView evalSnapshot
    ) {
        Decision decision = triageAgent.evaluate(policy, cs.facts(), cs.revision());
        ExecutionGate.GateOutcome gate = ExecutionGate.check(decision, cs.facts(), cs.pin(), true);
        Map<Capability, List<Candidate>> candMap = new EnumMap<>(Capability.class);
        if (cs.pin() != null && !decision.resources().isEmpty()) {
            for (Capability cap : decision.resources()) {
                candMap.put(cap, allocationAgent.rankCandidates(graphView, evalSnapshot, cs.pin().zoneId(), cap));
            }
        }
        int prio = triageAgent.highestResourcePriority(decision, policy);
        return new WorkerEvalResult(cs.caseId(), decision, gate, candMap, prio);
    }

    private List<String> computePendingOrder(
            DispatchState st,
            CompiledPolicy policy,
            Map<String, WorkerEvalResult> evalMap
    ) {
        return st.caseSnapshots().stream()
                .filter(c -> !c.phase().name().equals("CLOSED"))
                .sorted(Comparator
                        .<CaseSnapshot>comparingInt(c -> {
                            WorkerEvalResult r = evalMap.get(c.caseId());
                            if (r != null) return -r.decision().urgency().rank();
                            return c.decision() != null ? -c.decision().urgency().rank() : 0;
                        })
                        .thenComparingInt(c -> {
                            WorkerEvalResult r = evalMap.get(c.caseId());
                            if (r != null) return -r.highestResourcePriority();
                            return c.decision() != null ? -triageAgent.highestResourcePriority(c.decision(), policy) : 0;
                        })
                        .thenComparingLong(CaseSnapshot::openedSeq)
                        .thenComparing(CaseSnapshot::caseId))
                .map(CaseSnapshot::caseId)
                .toList();
    }

    private static void cancelAll(List<Future<WorkerEvalResult>> futures) {
        for (Future<?> f : futures) {
            f.cancel(true);
        }
    }

    private EventJournal candJournalEmptyView() {
        return new EventJournal(runId, catalog.active().hash());
    }

    private WorldView buildWorldView(DispatchState st, PolicyCatalog cat, EventJournal j, List<String> pendingOrder) {
        return new WorldView(
                runId,
                st.seq(),
                st.now(),
                cat.activeSummary(),
                st.caseSnapshots(),
                st.unitSnapshots(),
                st.bindingSnapshots(),
                pendingOrder,
                st.activeAlerts(),
                j.latestTraces(100)
        );
    }

    private static String serializeEnvelopeForJournal(EventEnvelope env) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("runId", env.runId());
        m.put("eventId", env.eventId());
        m.put("type", env.type().wire());
        if (env.caseId() != null) {
            m.put("caseId", env.caseId());
        }
        if (env.revision() != null) {
            m.put("revision", env.revision());
        }
        m.put("data", envDataWire(env.data()));
        return StrictJson.stringify(m);
    }

    private static Map<String, Object> envDataWire(EventPayload payload) {
        Map<String, Object> m = new LinkedHashMap<>();
        switch (payload) {
            case EventPayload.FactsPayload f -> {
                Facts facts = f.facts();
                m.put("tags", facts.tags().stream().map(pk.edu.imdad.model.Tag::wire).sorted().toList());
                Map<String, String> h = new LinkedHashMap<>();
                for (Hazard hz : Hazard.values()) {
                    h.put(hz.wire(), facts.hazards().get(hz).wire());
                }
                m.put("hazards", h);
                m.put("affected", facts.affected());
                m.put("placeText", facts.placeText());
                m.put("evidenceFields", facts.evidenceFields().stream().sorted().toList());
                m.put("flags", facts.flags().stream().map(pk.edu.imdad.model.Flag::wire).sorted().toList());
            }
            case EventPayload.PinPayload p -> {
                m.put("zoneId", p.pin().zoneId());
                m.put("lon", p.pin().lon());
                m.put("lat", p.pin().lat());
                m.put("confirmed", p.pin().confirmed());
            }
            case EventPayload.AvailabilityPayload a -> {
                m.put("unitId", a.unitId());
                m.put("serviceable", a.serviceable());
            }
            case EventPayload.TickPayload t -> m.put("seconds", t.seconds());
            case EventPayload.ApprovePayload ap -> {
                m.put("bindingId", ap.bindingId());
                m.put("expectedGeneration", ap.expectedGeneration());
            }
            case EventPayload.ClosePayload c -> m.put("reason", c.reason().wire());
            case EventPayload.RetryPayload ignored -> {
            }
        }
        return m;
    }

    /**
     * Computes deterministic canonical JSON for cycle-by-cycle replay verification (excluding traces/wall-clock).
     *
     * @param view world snapshot
     * @return canonical JSON string
     */
    public static String canonicalWorldJson(WorldView view) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("runId", view.runId());
        m.put("seq", view.seq());
        m.put("now", view.now());
        m.put("activePolicyHash", view.activePolicy().hash());
        m.put("cases", view.cases());
        m.put("units", view.units());
        m.put("bindings", view.bindings());
        m.put("pendingOrder", view.pendingOrder());
        m.put("alerts", view.alerts());
        return StrictJson.canonicalStringify(m);
    }

    private String buildJournalJsonl() {
        StringBuilder sb = new StringBuilder();
        Map<String, Object> header = new LinkedHashMap<>();
        header.put("kind", "header");
        header.put("runId", runId);
        header.put("fixture", fixtureName);
        header.put("initialPolicyHash", catalog.allPolicies().get(0).hash());
        sb.append(StrictJson.stringify(header)).append('\n');

        for (CompiledPolicy pol : catalog.allPolicies()) {
            Map<String, Object> p = new LinkedHashMap<>();
            p.put("kind", "policy");
            p.put("hash", pol.hash());
            p.put("source", pol.normalizedSource());
            sb.append(StrictJson.stringify(p)).append('\n');
        }
        for (EventJournal.CommittedCommand cmd : journal.commands()) {
            Map<String, Object> c = new LinkedHashMap<>();
            c.put("kind", "command");
            c.put("seq", cmd.seq());
            c.put("commandType", cmd.kind());
            c.put("payload", StrictJson.parseTree(cmd.rawPayloadJson()));
            c.put("cycleDigest", cmd.cycleDigest());
            sb.append(StrictJson.stringify(c)).append('\n');
        }
        for (Trace t : journal.latestTraces(Integer.MAX_VALUE)) {
            Map<String, Object> tr = new LinkedHashMap<>();
            tr.put("kind", "trace");
            tr.put("trace", t);
            sb.append(StrictJson.stringify(tr)).append('\n');
        }
        WorldView current = publishedView.get();
        Map<String, Object> digest = new LinkedHashMap<>();
        digest.put("kind", "digest");
        digest.put("seq", current.seq());
        digest.put("now", current.now());
        digest.put("policyHash", current.activePolicy().hash());
        digest.put("sha256", CanonicalHash.sha256Hex(canonicalWorldJson(current)));
        sb.append(StrictJson.stringify(digest)).append('\n');
        return sb.toString();
    }

    /**
     * Gracefully drains accepted commands and shuts down coordinator and evaluator workers.
     */
    @Override
    public void close() {
        accepting = false;
        shutdownRequested = true;
        coordinatorThread.interrupt();
        try {
            coordinatorThread.join(5_000L);
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        }
        // Fail any leftover commands if interrupted before drain
        Command leftover;
        while ((leftover = queue.poll()) != null) {
            leftover.future().completeExceptionally(
                    new DomainException(ErrorCode.CAPACITY_EXCEEDED, "Coordinator closed before processing", ""));
        }
        workerPool.shutdownNow();
        try {
            workerPool.awaitTermination(2_000L, TimeUnit.MILLISECONDS);
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        }
    }
}
