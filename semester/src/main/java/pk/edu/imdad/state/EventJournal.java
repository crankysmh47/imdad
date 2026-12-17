package pk.edu.imdad.state;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import pk.edu.imdad.model.DomainException;
import pk.edu.imdad.model.ErrorCode;
import pk.edu.imdad.model.ModelPreconditions;
import pk.edu.imdad.model.Receipt;
import pk.edu.imdad.model.Trace;

/**
 * Mutable encapsulated ADT recording committed audit traces, accepted commands, and idempotency receipts.
 */
public final class EventJournal {
    /** Maximum unique event receipts retained per run before requiring reset. */
    public static final int MAX_RECEIPTS = 20_000;

    /**
     * Immutable accepted external command record stored for deterministic journal replay.
     *
     * @param seq committed global sequence
     * @param kind command kind ({@code event}, {@code batch}, or {@code policy_activate})
     * @param rawPayloadJson serialized canonical command object
     * @param cycleDigest canonical SHA-256 world digest after this cycle
     */
    public record CommittedCommand(long seq, String kind, String rawPayloadJson, String cycleDigest) {
        /** Validates non-null command fields. */
        public CommittedCommand {
            ModelPreconditions.requireNonNegative(seq, "seq");
            Objects.requireNonNull(kind, "kind");
            Objects.requireNonNull(rawPayloadJson, "rawPayloadJson");
            ModelPreconditions.requireSha256Hex(cycleDigest, "cycleDigest");
        }
    }

    private final String runId;
    private final LinkedHashMap<String, Receipt> receipts = new LinkedHashMap<>();
    private final HashMap<String, String> payloadHashes = new HashMap<>();
    private final ArrayList<Trace> traces = new ArrayList<>();
    private final ArrayList<CommittedCommand> commands = new ArrayList<>();
    private final Set<String> knownPolicyHashes = new HashSet<>();

    /**
     * Constructs an empty event journal for a simulation run.
     *
     * <p>Precondition: {@code runId} matches ID regex and {@code initialPolicyHash} is valid SHA-256.
     * <p>Postcondition: journal is empty and satisfies {@code checkRep()}.
     *
     * @param runId active run identifier
     * @param initialPolicyHash initial active policy SHA-256
     */
    public EventJournal(String runId, String initialPolicyHash) {
        this.runId = ModelPreconditions.requireId(runId, "runId");
        ModelPreconditions.requireSha256Hex(initialPolicyHash, "initialPolicyHash");
        this.knownPolicyHashes.add(initialPolicyHash);
        assert checkRep();
    }

    /**
     * Constructs an empty event journal with no pre-registered policy hashes (caller must register before tracing).
     *
     * @param runId active run identifier
     */
    public EventJournal(String runId) {
        this.runId = ModelPreconditions.requireId(runId, "runId");
        assert checkRep();
    }

    private EventJournal(EventJournal source) {
        this.runId = source.runId;
        this.receipts.putAll(source.receipts);
        this.payloadHashes.putAll(source.payloadHashes);
        this.traces.addAll(source.traces);
        this.commands.addAll(source.commands);
        this.knownPolicyHashes.addAll(source.knownPolicyHashes);
        assert checkRep();
    }

    private boolean checkRep() {
        if (runId == null || !ModelPreconditions.ID_PATTERN.matcher(runId).matches()) {
            return false;
        }
        if (receipts.size() != payloadHashes.size() || receipts.size() > MAX_RECEIPTS) {
            return false;
        }
        for (String key : receipts.keySet()) {
            if (key == null || !payloadHashes.containsKey(key)) {
                return false;
            }
        }
        long lastSeq = -1L;
        for (Trace t : traces) {
            if (t == null || t.seq() < lastSeq || !knownPolicyHashes.contains(t.policyHash())) {
                return false;
            }
            lastSeq = t.seq();
        }
        return true;
    }

    /**
     * Returns an independent copy of this journal for atomic candidate cycle execution.
     *
     * <p>Precondition: {@code checkRep()} holds.
     * <p>Postcondition: mutations on the returned copy do not affect this journal.
     *
     * @return deep copy of {@code EventJournal}
     */
    public EventJournal copy() {
        assert checkRep();
        try {
            return new EventJournal(this);
        } finally {
            assert checkRep();
        }
    }

    /**
     * Registers a compiled policy hash as valid for subsequent trace records.
     *
     * <p>Precondition: {@code policyHash} is a valid 64-char SHA-256 hex digest.
     * <p>Postcondition: {@code policyHash} is accepted in trace validation.
     *
     * @param policyHash SHA-256 hex digest
     */
    public void registerPolicyHash(String policyHash) {
        assert checkRep();
        try {
            knownPolicyHashes.add(ModelPreconditions.requireSha256Hex(policyHash, "policyHash"));
        } finally {
            assert checkRep();
        }
    }

    private static String keyOf(String runId, String eventId) {
        return runId + "\0" + eventId;
    }

    /**
     * Looks up a prior receipt by {@code (runId, eventId)}, throwing 409 if payload hash conflicts.
     *
     * <p>Precondition: {@code runId}, {@code eventId}, and {@code payloadHash} are non-null.
     * <p>Postcondition: journal state is unchanged.
     *
     * @param runId run ID
     * @param eventId event ID
     * @param payloadHash canonical payload hash
     * @return existing receipt with {@code idempotentReplay=true}, or null if unseen
     * @throws DomainException with {@link ErrorCode#STALE_RUN} if {@code runId} differs from active run,
     *         or {@link ErrorCode#IDEMPOTENCY_CONFLICT} if the same key was seen with a different payload
     */
    public Receipt findIdempotent(String runId, String eventId, String payloadHash) {
        assert checkRep();
        try {
            ModelPreconditions.requireId(runId, "runId");
            ModelPreconditions.requireId(eventId, "eventId");
            Objects.requireNonNull(payloadHash, "payloadHash");
            if (!this.runId.equals(runId)) {
                throw new DomainException(ErrorCode.STALE_RUN,
                        "Run ID '" + runId + "' does not match active run '" + this.runId + "'", "runId");
            }
            String key = keyOf(runId, eventId);
            Receipt existing = receipts.get(key);
            if (existing == null) {
                return null;
            }
            String expectedHash = payloadHashes.get(key);
            if (!payloadHash.equals(expectedHash)) {
                throw new DomainException(
                        ErrorCode.IDEMPOTENCY_CONFLICT,
                        "Event ID '" + eventId + "' already used with different payload",
                        "eventId"
                );
            }
            return new Receipt(
                    existing.runId(),
                    existing.eventId(),
                    existing.seq(),
                    existing.eventType(),
                    existing.changedCaseIds(),
                    existing.policyHash(),
                    existing.logicalTime(),
                    true
            );
        } finally {
            assert checkRep();
        }
    }

    /**
     * Records a committed receipt, optional accepted command entry, and its trace entries.
     *
     * <p>Precondition: key is unseen, receipt count is below {@link #MAX_RECEIPTS}, and all trace policy hashes are registered.
     * <p>Postcondition: receipt, command, and traces are appended atomically.
     *
     * @param receipt committed receipt
     * @param payloadHash canonical payload hash
     * @param newTraces trace entries emitted in this commit
     * @param command committed command record for replay (nullable in unit tests)
     * @throws DomainException if receipt cap reached or duplicate key
     */
    public void recordCommit(Receipt receipt, String payloadHash, List<Trace> newTraces, CommittedCommand command) {
        assert checkRep();
        try {
            Objects.requireNonNull(receipt, "receipt");
            Objects.requireNonNull(payloadHash, "payloadHash");
            if (!this.runId.equals(receipt.runId())) {
                throw new DomainException(ErrorCode.STALE_RUN, "Mismatched runId", "runId");
            }
            if (receipts.size() >= MAX_RECEIPTS) {
                throw new DomainException(ErrorCode.CAPACITY_EXCEEDED,
                        "Run receipt limit of " + MAX_RECEIPTS + " reached; reset simulation to start a new run",
                        "runId");
            }
            String key = keyOf(receipt.runId(), receipt.eventId());
            if (receipts.containsKey(key)) {
                throw new DomainException(ErrorCode.IDEMPOTENCY_CONFLICT, "Duplicate eventId: " + receipt.eventId(), "eventId");
            }
            if (newTraces != null) {
                for (Trace t : newTraces) {
                    if (!knownPolicyHashes.contains(t.policyHash())) {
                        throw new IllegalArgumentException("Unknown policyHash in trace: " + t.policyHash());
                    }
                }
                traces.addAll(newTraces);
            }
            receipts.put(key, receipt);
            payloadHashes.put(key, payloadHash);
            if (command != null) {
                commands.add(command);
            }
        } finally {
            assert checkRep();
        }
    }

    /**
     * Convenience overload recording a committed receipt and traces without a command record.
     *
     * @param receipt committed receipt
     * @param payloadHash canonical payload hash
     * @param newTraces trace entries
     */
    public void recordCommit(Receipt receipt, String payloadHash, List<Trace> newTraces) {
        recordCommit(receipt, payloadHash, newTraces, null);
    }

    /**
     * Returns an immutable copy of the latest {@code limit} traces in chronological order.
     *
     * <p>Precondition: {@code limit >= 0} and {@code checkRep()} holds.
     * <p>Postcondition: journal state is unchanged.
     *
     * @param limit maximum trailing traces to return
     * @return immutable list of traces
     */
    public List<Trace> latestTraces(int limit) {
        assert checkRep();
        try {
            if (limit <= 0 || traces.isEmpty()) {
                return List.of();
            }
            int from = Math.max(0, traces.size() - limit);
            return List.copyOf(traces.subList(from, traces.size()));
        } finally {
            assert checkRep();
        }
    }

    /**
     * Returns all committed commands in accepted order for replay export.
     *
     * <p>Precondition: {@code checkRep()} holds.
     * <p>Postcondition: returned list is unmodifiable and journal state is unchanged.
     *
     * @return immutable list of committed commands
     */
    public List<CommittedCommand> commands() {
        assert checkRep();
        try {
            return List.copyOf(commands);
        } finally {
            assert checkRep();
        }
    }

    /**
     * Returns the current unique receipt count in this run.
     *
     * @return receipt count
     */
    public int receiptCount() {
        assert checkRep();
        try {
            return receipts.size();
        } finally {
            assert checkRep();
        }
    }
}
