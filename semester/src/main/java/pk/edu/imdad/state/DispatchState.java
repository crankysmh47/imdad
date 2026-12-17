package pk.edu.imdad.state;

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
import java.util.TreeMap;
import pk.edu.imdad.model.Action;
import pk.edu.imdad.model.Alert;
import pk.edu.imdad.model.Binding;
import pk.edu.imdad.model.BindingStage;
import pk.edu.imdad.model.Candidate;
import pk.edu.imdad.model.Capability;
import pk.edu.imdad.model.CasePhase;
import pk.edu.imdad.model.CaseSnapshot;
import pk.edu.imdad.model.CloseReason;
import pk.edu.imdad.model.Decision;
import pk.edu.imdad.model.DomainException;
import pk.edu.imdad.model.ErrorCode;
import pk.edu.imdad.model.Facts;
import pk.edu.imdad.model.ModelPreconditions;
import pk.edu.imdad.model.Pin;
import pk.edu.imdad.model.UnitSnapshot;
import pk.edu.imdad.model.UnitStatus;

/**
 * Mutable encapsulated ADT owning simulated cases, units, exclusive bindings, alerts, and logical clock.
 */
public final class DispatchState {
    private final Thread ownerThread;
    private final TreeMap<String, CaseState> cases = new TreeMap<>();
    private final TreeMap<String, UnitState> units = new TreeMap<>();
    private final TreeMap<String, Binding> bindings = new TreeMap<>();
    private long now;
    private long seq;
    private long cycleId;

    private static final class UnitState {
        final String id;
        final String homeZone;
        final Capability capability;
        boolean serviceable;

        UnitState(String id, String homeZone, Capability capability, boolean serviceable) {
            this.id = id;
            this.homeZone = homeZone;
            this.capability = capability;
            this.serviceable = serviceable;
        }

        UnitState copy() {
            return new UnitState(id, homeZone, capability, serviceable);
        }
    }

    private static final class CaseState {
        final String caseId;
        long revision;
        Facts facts;
        Pin pin;
        Decision decision;
        boolean policyConflict;
        boolean closed;
        CloseReason closeReason;
        boolean manualReview;
        boolean paused;
        final long openedSeq;
        long generation;
        Long shortageSince;
        boolean shortageEscalated;
        List<Capability> missingCapabilities = List.of();
        Map<Capability, List<Candidate>> candidates = Map.of();
        final List<Alert> alerts = new ArrayList<>();

        CaseState(String caseId, long revision, Facts facts, long openedSeq) {
            this.caseId = caseId;
            this.revision = revision;
            this.facts = facts;
            this.openedSeq = openedSeq;
            this.generation = 1L;
        }

        CaseState copy() {
            CaseState c = new CaseState(caseId, revision, facts, openedSeq);
            c.pin = pin;
            c.decision = decision;
            c.policyConflict = policyConflict;
            c.closed = closed;
            c.closeReason = closeReason;
            c.manualReview = manualReview;
            c.paused = paused;
            c.generation = generation;
            c.shortageSince = shortageSince;
            c.shortageEscalated = shortageEscalated;
            c.missingCapabilities = missingCapabilities;
            c.candidates = copyCandMap(candidates);
            c.alerts.addAll(alerts);
            return c;
        }

        private static Map<Capability, List<Candidate>> copyCandMap(Map<Capability, List<Candidate>> src) {
            if (src == null || src.isEmpty()) {
                return Map.of();
            }
            EnumMap<Capability, List<Candidate>> m = new EnumMap<>(Capability.class);
            for (var e : src.entrySet()) {
                m.put(e.getKey(), List.copyOf(e.getValue()));
            }
            return m;
        }
    }

    /**
     * Constructs initial dispatch state from a unit roster bound to the creating thread.
     *
     * <p>Precondition: {@code units} is non-null with unique valid unit IDs.
     * <p>Postcondition: state has zero cases, zero bindings, clock 0, and satisfies {@code checkRep()}.
     *
     * @param units initial unit roster
     */
    public DispatchState(List<UnitSnapshot> units) {
        Objects.requireNonNull(units, "units");
        this.ownerThread = Thread.currentThread();
        for (UnitSnapshot u : units) {
            Objects.requireNonNull(u, "unit");
            if (this.units.containsKey(u.id())) {
                throw new DomainException(ErrorCode.VALIDATION_ERROR, "Duplicate unit ID: " + u.id(), "units");
            }
            this.units.put(u.id(), new UnitState(u.id(), u.homeZone(), u.capability(), u.serviceable()));
        }
        assert checkRep();
    }

    private DispatchState(DispatchState src, Thread targetOwner) {
        this.ownerThread = targetOwner;
        this.now = src.now;
        this.seq = src.seq;
        this.cycleId = src.cycleId;
        for (var e : src.cases.entrySet()) {
            this.cases.put(e.getKey(), e.getValue().copy());
        }
        for (var e : src.units.entrySet()) {
            this.units.put(e.getKey(), e.getValue().copy());
        }
        this.bindings.putAll(src.bindings);
        assert checkRep();
    }

    private void requireOwner() {
        if (Thread.currentThread() != ownerThread) {
            throw new IllegalStateException("DispatchState accessed outside owning thread: " + Thread.currentThread().getName());
        }
    }

    private boolean checkRep() {
        if (now < 0 || seq < 0 || cycleId < 0) {
            return false;
        }
        for (var e : cases.entrySet()) {
            if (e.getKey() == null || e.getValue() == null || !e.getKey().equals(e.getValue().caseId)) {
                return false;
            }
            if (e.getValue().revision <= 0 || e.getValue().generation <= 0 || e.getValue().openedSeq < 0) {
                return false;
            }
        }
        for (var e : units.entrySet()) {
            if (e.getKey() == null || e.getValue() == null || !e.getKey().equals(e.getValue().id)) {
                return false;
            }
        }
        Set<String> boundUnits = new HashSet<>();
        Set<String> boundCaseCaps = new HashSet<>();
        for (var e : bindings.entrySet()) {
            String key = e.getKey();
            Binding b = e.getValue();
            if (key == null || b == null || !key.equals(b.id())) {
                return false;
            }
            CaseState cs = cases.get(b.caseId());
            if (cs == null || cs.closed) {
                return false;
            }
            UnitState us = units.get(b.unitId());
            if (us == null || !us.serviceable || us.capability != b.capability()) {
                return false;
            }
            if (!boundUnits.add(b.unitId())) {
                return false;
            }
            if (!boundCaseCaps.add(b.caseId() + "\0" + b.capability().wire())) {
                return false;
            }
            if (b.stage() == BindingStage.HELD) {
                if (cs.pin == null || !cs.pin.confirmed()) {
                    return false;
                }
                if (cs.decision == null
                        || !b.policyHash().equals(cs.decision.policyHash())
                        || b.factsRevision() != cs.decision.factsRevision()
                        || cs.decision.action() != Action.SUGGEST_DISPATCH
                        || !cs.decision.resources().contains(b.capability())) {
                    return false;
                }
                if (b.expiresAt() == null || b.expiresAt() <= b.createdAt() || b.expiresAt() <= now) {
                    return false;
                }
            }
        }
        return true;
    }

    /**
     * Creates an independent deep copy owned by the calling thread for candidate cycle mutations.
     *
     * <p>Precondition: caller owns this state and {@code checkRep()} holds.
     * <p>Postcondition: returned copy is decoupled from this instance.
     *
     * @return deep copy of {@code DispatchState}
     */
    public DispatchState copyForCurrentThread() {
        assert checkRep();
        try {
            requireOwner();
            return new DispatchState(this, Thread.currentThread());
        } finally {
            assert checkRep();
        }
    }

    /**
     * Advances sequence and cycle counters by 1 with overflow checks.
     *
     * <p>Precondition: caller owns this state.
     * <p>Postcondition: {@code seq} and {@code cycleId} increment by 1.
     *
     * @return new cycleId
     */
    public long beginCycle() {
        assert checkRep();
        try {
            requireOwner();
            seq = ModelPreconditions.incrementExact(seq, "seq");
            cycleId = ModelPreconditions.incrementExact(cycleId, "cycleId");
            return cycleId;
        } finally {
            assert checkRep();
        }
    }

    /**
     * Returns current logical clock seconds.
     * @return logical clock seconds
     */
    public long now() {
        assert checkRep();
        try {
            requireOwner();
            return now;
        } finally {
            assert checkRep();
        }
    }

    /**
     * Returns current committed sequence counter.
     * @return sequence number
     */
    public long seq() {
        assert checkRep();
        try {
            requireOwner();
            return seq;
        } finally {
            assert checkRep();
        }
    }

    /**
     * Returns current cycle counter.
     * @return cycle ID
     */
    public long cycleId() {
        assert checkRep();
        try {
            requireOwner();
            return cycleId;
        } finally {
            assert checkRep();
        }
    }

    /**
     * Returns count of currently open (non-closed) cases.
     * @return open case count
     */
    public int openCaseCount() {
        assert checkRep();
        try {
            requireOwner();
            int count = 0;
            for (CaseState c : cases.values()) {
                if (!c.closed) {
                    count++;
                }
            }
            return count;
        } finally {
            assert checkRep();
        }
    }

    /**
     * Returns immutable sorted unit snapshots reflecting current bindings and serviceability.
     * @return sorted list of {@link UnitSnapshot}
     */
    public List<UnitSnapshot> unitSnapshots() {
        assert checkRep();
        try {
            requireOwner();
            Map<String, Binding> byUnit = new HashMap<>();
            for (Binding b : bindings.values()) {
                byUnit.put(b.unitId(), b);
            }
            List<UnitSnapshot> out = new ArrayList<>(units.size());
            for (UnitState u : units.values()) {
                UnitStatus status;
                if (!u.serviceable) {
                    status = UnitStatus.UNAVAILABLE;
                } else {
                    Binding b = byUnit.get(u.id);
                    if (b == null) {
                        status = UnitStatus.AVAILABLE;
                    } else {
                        status = b.stage() == BindingStage.HELD ? UnitStatus.HELD : UnitStatus.ASSIGNED;
                    }
                }
                out.add(new UnitSnapshot(u.id, u.homeZone, u.capability, u.serviceable, status));
            }
            return List.copyOf(out);
        } finally {
            assert checkRep();
        }
    }

    /**
     * Returns immutable sorted active binding snapshots.
     * @return sorted list of {@link Binding}
     */
    public List<Binding> bindingSnapshots() {
        assert checkRep();
        try {
            requireOwner();
            return List.copyOf(bindings.values());
        } finally {
            assert checkRep();
        }
    }

    /**
     * Returns immutable sorted case snapshots computed from current state.
     * @return sorted list of {@link CaseSnapshot}
     */
    public List<CaseSnapshot> caseSnapshots() {
        assert checkRep();
        try {
            requireOwner();
            Map<String, List<Binding>> byCase = new HashMap<>();
            for (Binding b : bindings.values()) {
                byCase.computeIfAbsent(b.caseId(), k -> new ArrayList<>()).add(b);
            }
            List<CaseSnapshot> out = new ArrayList<>(cases.size());
            for (CaseState c : cases.values()) {
                List<Binding> cb = byCase.getOrDefault(c.caseId, List.of());
                CasePhase phase = computePhase(c, cb);
                out.add(new CaseSnapshot(
                        c.caseId,
                        c.revision,
                        c.facts,
                        c.pin,
                        c.decision,
                        phase,
                        c.missingCapabilities,
                        c.alerts,
                        c.candidates,
                        c.openedSeq,
                        c.generation
                ));
            }
            return List.copyOf(out);
        } finally {
            assert checkRep();
        }
    }

    /**
     * Returns all active alerts sorted by case ID and creation time.
     * @return immutable list of {@link Alert}
     */
    public List<Alert> activeAlerts() {
        assert checkRep();
        try {
            requireOwner();
            List<Alert> out = new ArrayList<>();
            for (CaseState c : cases.values()) {
                if (!c.closed) {
                    out.addAll(c.alerts);
                }
            }
            out.sort(Comparator.comparingLong(Alert::createdAt).thenComparing(Alert::caseId).thenComparing(Alert::code));
            return List.copyOf(out);
        } finally {
            assert checkRep();
        }
    }

    private static CasePhase computePhase(CaseState c, List<Binding> cb) {
        if (c.closed) {
            return CasePhase.CLOSED;
        }
        if (c.manualReview) {
            return CasePhase.MANUAL_REVIEW;
        }
        if (c.paused) {
            return CasePhase.PAUSED;
        }
        if (c.decision == null || c.policyConflict || c.decision.action() != Action.SUGGEST_DISPATCH || c.decision.resources().isEmpty()) {
            return CasePhase.REVIEW;
        }
        if (c.pin == null || !c.pin.confirmed()) {
            return CasePhase.NEEDS_PIN;
        }
        if (cb.isEmpty()) {
            return CasePhase.WAITING;
        }
        if (!c.missingCapabilities.isEmpty()) {
            return CasePhase.PARTIAL;
        }
        boolean anyHeld = cb.stream().anyMatch(b -> b.stage() == BindingStage.HELD);
        return anyHeld ? CasePhase.HELD : CasePhase.ASSIGNED;
    }

    /**
     * Applies or replaces full facts on a case, releasing unapproved holds before reevaluation.
     *
     * @param caseId target case ID
     * @param revision strictly increasing positive revision
     * @param facts validated facts snapshot
     * @param maxOpenCases maximum allowed open cases
     * @return released held unit IDs if any
     */
    public List<String> applyFacts(String caseId, long revision, Facts facts, int maxOpenCases) {
        assert checkRep();
        try {
            requireOwner();
            CaseState cs = cases.get(caseId);
            if (cs == null) {
                if (openCaseCount() >= maxOpenCases) {
                    throw new DomainException(ErrorCode.CAPACITY_EXCEEDED, "Open case cap of " + maxOpenCases + " reached", "caseId");
                }
                cs = new CaseState(caseId, revision, facts, seq);
                cases.put(caseId, cs);
                return List.of();
            }
            if (cs.closed) {
                throw new DomainException(ErrorCode.CASE_CLOSED, "Case '" + caseId + "' is closed", "caseId");
            }
            if (revision <= cs.revision) {
                throw new DomainException(ErrorCode.STALE_REVISION, "Revision must increase above " + cs.revision, "revision");
            }
            cs.revision = revision;
            cs.facts = facts;
            cs.paused = false;
            removeAlertsByCode(cs, "HOLD_EXPIRED");
            cs.generation = ModelPreconditions.incrementExact(cs.generation, "generation");
            return releaseHeldBindingsForCase(caseId);
        } finally {
            assert checkRep();
        }
    }

    /**
     * Applies a pin update on an open case, invalidating prior holds on change and freezing manual review if assigned.
     *
     * @param caseId target case ID
     * @param pin new validated pin
     * @return released held unit IDs
     */
    public List<String> applyPin(String caseId, Pin pin) {
        assert checkRep();
        try {
            requireOwner();
            CaseState cs = cases.get(caseId);
            if (cs == null) {
                throw new DomainException(ErrorCode.NOT_FOUND, "Unknown caseId: " + caseId, "caseId");
            }
            if (cs.closed) {
                throw new DomainException(ErrorCode.CASE_CLOSED, "Case '" + caseId + "' is closed", "caseId");
            }
            boolean changed = !Objects.equals(cs.pin, pin);
            List<String> released = List.of();
            if (changed) {
                released = releaseHeldBindingsForCase(caseId);
                boolean hasAssigned = bindings.values().stream()
                        .anyMatch(b -> b.caseId().equals(caseId) && b.stage() == BindingStage.ASSIGNED);
                if (hasAssigned && !cs.manualReview) {
                    cs.manualReview = true;
                    cs.alerts.add(new Alert("MANUAL_REVIEW", caseId,
                            "Confirmed pin changed with an active assignment; manual review required", now, List.of()));
                }
                cs.pin = pin;
                cs.generation = ModelPreconditions.incrementExact(cs.generation, "generation");
            }
            return released;
        } finally {
            assert checkRep();
        }
    }

    /**
     * Toggles unit serviceability, immediately invalidating any binding on loss.
     *
     * @param unitId target unit ID
     * @param serviceable new serviceability
     * @return lost binding if unit became unserviceable while bound, else null
     */
    public Binding applyAvailability(String unitId, boolean serviceable) {
        assert checkRep();
        try {
            requireOwner();
            UnitState us = units.get(unitId);
            if (us == null) {
                throw new DomainException(ErrorCode.NOT_FOUND, "Unknown unitId: " + unitId, "data.unitId");
            }
            us.serviceable = serviceable;
            if (!serviceable) {
                Binding lost = null;
                for (Binding b : bindings.values()) {
                    if (b.unitId().equals(unitId)) {
                        lost = b;
                        break;
                    }
                }
                if (lost != null) {
                    bindings.remove(lost.id());
                    CaseState cs = cases.get(lost.caseId());
                    if (cs != null) {
                        cs.generation = ModelPreconditions.incrementExact(cs.generation, "generation");
                    }
                    return lost;
                }
            }
            return null;
        } finally {
            assert checkRep();
        }
    }

    /**
     * Approves an active HELD binding on a case if generation, policy, facts, pin, and unit are valid.
     *
     * @param caseId case ID
     * @param bindingId held binding ID
     * @param expectedGeneration expected material case generation
     * @param activePolicyHash current active policy hash
     * @return updated {@link Binding} at stage {@link BindingStage#ASSIGNED}
     */
    public Binding applyApprove(String caseId, String bindingId, long expectedGeneration, String activePolicyHash) {
        assert checkRep();
        try {
            requireOwner();
            CaseState cs = cases.get(caseId);
            if (cs == null) {
                throw new DomainException(ErrorCode.NOT_FOUND, "Unknown caseId: " + caseId, "caseId");
            }
            if (cs.closed) {
                throw new DomainException(ErrorCode.CASE_CLOSED, "Case '" + caseId + "' is closed", "caseId");
            }
            Binding b = bindings.get(bindingId);
            if (b != null && b.caseId().equals(caseId) && b.stage() != BindingStage.HELD) {
                throw new DomainException(ErrorCode.ASSIGNMENT_CONFLICT, "Binding '" + bindingId + "' is already assigned", "data.bindingId");
            }
            if (cs.generation != expectedGeneration) {
                throw new DomainException(ErrorCode.STALE_GENERATION,
                        "Expected generation " + expectedGeneration + " does not match " + cs.generation,
                        "data.expectedGeneration");
            }
            if (b == null || !b.caseId().equals(caseId)) {
                throw new DomainException(ErrorCode.ASSIGNMENT_CONFLICT, "No active binding '" + bindingId + "' on case", "data.bindingId");
            }
            if (b.expiresAt() == null || now >= b.expiresAt()) {
                throw new DomainException(ErrorCode.ASSIGNMENT_CONFLICT, "Binding '" + bindingId + "' has expired", "data.bindingId");
            }
            if (!activePolicyHash.equals(b.policyHash()) || cs.decision == null || !activePolicyHash.equals(cs.decision.policyHash())) {
                throw new DomainException(ErrorCode.STALE_POLICY_HASH, "Binding policy hash is stale", "data.bindingId");
            }
            if (cs.facts == null || b.factsRevision() != cs.revision) {
                throw new DomainException(ErrorCode.STALE_REVISION, "Binding facts revision is stale", "data.bindingId");
            }
            if (cs.pin == null || !cs.pin.confirmed()) {
                throw new DomainException(ErrorCode.ASSIGNMENT_CONFLICT, "Confirmed pin required for approval", "data.bindingId");
            }
            UnitState us = units.get(b.unitId());
            if (us == null || !us.serviceable) {
                throw new DomainException(ErrorCode.ASSIGNMENT_CONFLICT, "Unit '" + b.unitId() + "' is not serviceable", "data.bindingId");
            }

            Binding assigned = new Binding(
                    b.id(), b.caseId(), b.unitId(), b.capability(),
                    BindingStage.ASSIGNED, b.createdAt(), null,
                    b.policyHash(), b.factsRevision(), b.etaSeconds()
            );
            bindings.put(assigned.id(), assigned);
            cs.generation = ModelPreconditions.incrementExact(cs.generation, "generation");
            return assigned;
        } finally {
            assert checkRep();
        }
    }

    /**
     * Closes a case terminally and releases all active bindings on it.
     *
     * @param caseId target case ID
     * @param reason close reason
     * @return list of released unit IDs
     */
    public List<String> applyClose(String caseId, CloseReason reason) {
        assert checkRep();
        try {
            requireOwner();
            CaseState cs = cases.get(caseId);
            if (cs == null) {
                throw new DomainException(ErrorCode.NOT_FOUND, "Unknown caseId: " + caseId, "caseId");
            }
            if (cs.closed) {
                throw new DomainException(ErrorCode.CASE_CLOSED, "Case '" + caseId + "' is already closed", "caseId");
            }
            List<String> released = new ArrayList<>();
            var it = bindings.entrySet().iterator();
            while (it.hasNext()) {
                var e = it.next();
                if (e.getValue().caseId().equals(caseId)) {
                    released.add(e.getValue().unitId());
                    it.remove();
                }
            }
            cs.closed = true;
            cs.closeReason = reason;
            cs.paused = false;
            cs.shortageSince = null;
            cs.shortageEscalated = false;
            cs.missingCapabilities = List.of();
            cs.alerts.clear();
            cs.generation = ModelPreconditions.incrementExact(cs.generation, "generation");
            return List.copyOf(released);
        } finally {
            assert checkRep();
        }
    }

    /**
     * Clears an expired-hold pause on an open case so fresh planning can proceed.
     *
     * @param caseId target case ID
     */
    public void applyRetry(String caseId) {
        assert checkRep();
        try {
            requireOwner();
            CaseState cs = cases.get(caseId);
            if (cs == null) {
                throw new DomainException(ErrorCode.NOT_FOUND, "Unknown caseId: " + caseId, "caseId");
            }
            if (cs.closed) {
                throw new DomainException(ErrorCode.CASE_CLOSED, "Case '" + caseId + "' is closed", "caseId");
            }
            if (cs.paused) {
                cs.paused = false;
                removeAlertsByCode(cs, "HOLD_EXPIRED");
                cs.generation = ModelPreconditions.incrementExact(cs.generation, "generation");
            }
        } finally {
            assert checkRep();
        }
    }

    /**
     * Releases all unapproved HELD bindings across all open cases (used before policy swap reevaluation).
     *
     * @return affected case IDs
     */
    public Set<String> releaseAllHeldBindings() {
        assert checkRep();
        try {
            requireOwner();
            Set<String> affected = new HashSet<>();
            var it = bindings.entrySet().iterator();
            while (it.hasNext()) {
                Binding b = it.next().getValue();
                if (b.stage() == BindingStage.HELD) {
                    it.remove();
                    affected.add(b.caseId());
                    CaseState cs = cases.get(b.caseId());
                    if (cs != null) {
                        cs.generation = ModelPreconditions.incrementExact(cs.generation, "generation");
                    }
                }
            }
            return Set.copyOf(affected);
        } finally {
            assert checkRep();
        }
    }

    /**
     * Advances logical clock by {@code seconds}, processing hold expiries and shortage escalations
     * in chronological order (expiry first on ties).
     *
     * @param seconds tick duration in [1, 3600]
     * @param shortageDurationSeconds continuous shortage threshold before escalation (60s)
     * @return chronological deadline outcomes
     */
    public List<DeadlineOutcome> advanceClock(int seconds, long shortageDurationSeconds) {
        assert checkRep();
        try {
            requireOwner();
            long oldNow = now;
            long targetNow = Math.addExact(oldNow, seconds);

            record DueItem(long time, int order, String caseId, String bindingId) {
            }
            List<DueItem> due = new ArrayList<>();
            for (Binding b : bindings.values()) {
                if (b.stage() == BindingStage.HELD && b.expiresAt() != null && b.expiresAt() <= targetNow) {
                    due.add(new DueItem(b.expiresAt(), 0, b.caseId(), b.id()));
                }
            }
            for (CaseState c : cases.values()) {
                if (!c.closed && c.shortageSince != null && !c.shortageEscalated) {
                    long escTime = Math.addExact(c.shortageSince, shortageDurationSeconds);
                    if (escTime <= targetNow) {
                        due.add(new DueItem(escTime, 1, c.caseId, null));
                    }
                }
            }
            due.sort(Comparator.comparingLong(DueItem::time).thenComparingInt(DueItem::order).thenComparing(DueItem::caseId));

            List<DeadlineOutcome> outcomes = new ArrayList<>();
            for (DueItem item : due) {
                if (item.order() == 0) {
                    Binding removed = bindings.remove(item.bindingId());
                    if (removed != null) {
                        CaseState cs = cases.get(item.caseId());
                        if (cs != null) {
                            cs.paused = true;
                            cs.alerts.add(new Alert("HOLD_EXPIRED", cs.caseId,
                                    "Hold " + removed.id() + " on " + removed.unitId() + " expired at t=" + item.time(),
                                    item.time(), List.of()));
                            cs.generation = ModelPreconditions.incrementExact(cs.generation, "generation");
                        }
                        outcomes.add(new DeadlineOutcome("HOLD_EXPIRED", item.caseId(), item.time(), removed.unitId()));
                    }
                } else {
                    CaseState cs = cases.get(item.caseId());
                    if (cs != null && !cs.closed && cs.shortageSince != null && !cs.shortageEscalated && !cs.missingCapabilities.isEmpty()) {
                        cs.shortageEscalated = true;
                        cs.alerts.add(new Alert("SHORTAGE", cs.caseId,
                                "Continuous unit shortage >= " + shortageDurationSeconds + "s for " + cs.missingCapabilities,
                                item.time(), cs.missingCapabilities));
                        outcomes.add(new DeadlineOutcome("SHORTAGE", cs.caseId, item.time(), null));
                    }
                }
            }
            this.now = targetNow;
            return List.copyOf(outcomes);
        } finally {
            assert checkRep();
        }
    }

    /**
     * Outcome emitted when a tick crosses a hold expiry or shortage escalation deadline.
     *
     * @param kind {@code HOLD_EXPIRED} or {@code SHORTAGE}
     * @param caseId affected case ID
     * @param logicalTime deadline logical timestamp
     * @param unitId released unit ID for expiry, else null
     */
    public record DeadlineOutcome(String kind, String caseId, long logicalTime, String unitId) {
    }

    /**
     * Records worker evaluation results (decision, conflict flag, and candidate map) onto an open case.
     *
     * @param caseId case ID
     * @param decision evaluated IDRL decision
     * @param policyConflict true if {@code ExecutionGate} flagged a policy conflict
     * @param conflictReason optional conflict explanation
     * @param candidates ranked candidate map per capability
     * @return true if existing assigned bindings conflict with the updated plan (triggers manual review)
     */
    public boolean recordEvaluation(
            String caseId,
            Decision decision,
            boolean policyConflict,
            String conflictReason,
            Map<Capability, List<Candidate>> candidates
    ) {
        assert checkRep();
        try {
            requireOwner();
            CaseState cs = cases.get(caseId);
            if (cs == null || cs.closed) {
                return false;
            }
            boolean changed = !Objects.equals(cs.decision, decision) || cs.policyConflict != policyConflict;
            cs.decision = decision;
            cs.policyConflict = policyConflict;
            cs.candidates = CaseState.copyCandMap(candidates);
            removeAlertsByCode(cs, "POLICY_CONFLICT");
            if (policyConflict && conflictReason != null) {
                cs.alerts.add(new Alert("POLICY_CONFLICT", caseId, conflictReason, now, List.of()));
            }
            if (changed) {
                cs.generation = ModelPreconditions.incrementExact(cs.generation, "generation");
            }
            boolean triggersManualReview = false;
            for (Binding b : bindings.values()) {
                if (b.caseId().equals(caseId) && b.stage() == BindingStage.ASSIGNED) {
                    boolean allowed = !policyConflict
                            && decision.action() == Action.SUGGEST_DISPATCH
                            && decision.resources().contains(b.capability());
                    if (!allowed) {
                        triggersManualReview = true;
                        break;
                    }
                }
            }
            if (triggersManualReview && !cs.manualReview) {
                cs.manualReview = true;
                cs.alerts.add(new Alert("MANUAL_REVIEW", caseId,
                        "Updated policy/facts conflict with existing assigned unit; manual review required",
                        now, List.of()));
                cs.generation = ModelPreconditions.incrementExact(cs.generation, "generation");
            }
            return triggersManualReview;
        } finally {
            assert checkRep();
        }
    }

    /**
     * Checks whether a case currently allows new holds (open, not manualReview, not paused, not policyConflict).
     *
     * @param caseId case ID
     * @return true if new claims may be placed
     */
    public boolean canAcquireNewClaims(String caseId) {
        assert checkRep();
        try {
            requireOwner();
            CaseState cs = cases.get(caseId);
            return cs != null && !cs.closed && !cs.manualReview && !cs.paused && !cs.policyConflict;
        } finally {
            assert checkRep();
        }
    }

    /**
     * Checks whether {@code caseId} already has an active binding for {@code capability}.
     *
     * @param caseId case ID
     * @param capability capability
     * @return true if already covered
     */
    public boolean isCapabilityCovered(String caseId, Capability capability) {
        assert checkRep();
        try {
            requireOwner();
            for (Binding b : bindings.values()) {
                if (b.caseId().equals(caseId) && b.capability() == capability) {
                    return true;
                }
            }
            return false;
        } finally {
            assert checkRep();
        }
    }

    /**
     * Attempts to claim {@code unitId} as a HELD binding for {@code (caseId, capability)}.
     * Rechecks unit serviceability, exclusivity, pin, and decision immediately before insertion.
     *
     * @param bindingId deterministic binding ID
     * @param caseId case ID
     * @param unitId candidate unit ID
     * @param capability capability
     * @param etaSeconds travel estimate
     * @param holdTtlSeconds hold TTL (120s)
     * @return created {@link Binding}, or null if unit/case became ineligible
     */
    public Binding tryCreateHold(
            String bindingId,
            String caseId,
            String unitId,
            Capability capability,
            int etaSeconds,
            long holdTtlSeconds
    ) {
        assert checkRep();
        try {
            requireOwner();
            CaseState cs = cases.get(caseId);
            UnitState us = units.get(unitId);
            if (cs == null || us == null || cs.closed || cs.manualReview || cs.paused || cs.policyConflict) {
                return null;
            }
            if (!us.serviceable || us.capability != capability) {
                return null;
            }
            if (cs.pin == null || !cs.pin.confirmed() || cs.decision == null
                    || cs.decision.action() != Action.SUGGEST_DISPATCH
                    || !cs.decision.resources().contains(capability)) {
                return null;
            }
            for (Binding b : bindings.values()) {
                if (b.unitId().equals(unitId)) {
                    return null;
                }
                if (b.caseId().equals(caseId) && b.capability() == capability) {
                    return null;
                }
            }
            long expiresAt = Math.addExact(now, holdTtlSeconds);
            Binding hold = new Binding(
                    bindingId, caseId, unitId, capability, BindingStage.HELD,
                    now, expiresAt, cs.decision.policyHash(), cs.decision.factsRevision(), etaSeconds
            );
            bindings.put(hold.id(), hold);
            cs.generation = ModelPreconditions.incrementExact(cs.generation, "generation");
            return hold;
        } finally {
            assert checkRep();
        }
    }

    /**
     * Updates unmet capabilities and shortage episode state for a case after allocation.
     *
     * @param caseId case ID
     * @param unmet ordered list of still-missing capabilities
     */
    public void updateShortageState(String caseId, List<Capability> unmet) {
        assert checkRep();
        try {
            requireOwner();
            CaseState cs = cases.get(caseId);
            if (cs == null || cs.closed) {
                return;
            }
            List<Capability> cleanUnmet = unmet == null ? List.of() : List.copyOf(unmet);
            cs.missingCapabilities = cleanUnmet;
            if (cleanUnmet.isEmpty() || cs.paused || cs.manualReview || cs.policyConflict
                    || cs.pin == null || !cs.pin.confirmed()) {
                cs.shortageSince = null;
                cs.shortageEscalated = false;
                removeAlertsByCode(cs, "SHORTAGE");
            } else if (cs.shortageSince == null) {
                cs.shortageSince = now;
                cs.shortageEscalated = false;
            }
        } finally {
            assert checkRep();
        }
    }

    private List<String> releaseHeldBindingsForCase(String caseId) {
        List<String> released = new ArrayList<>();
        var it = bindings.entrySet().iterator();
        while (it.hasNext()) {
            Binding b = it.next().getValue();
            if (b.caseId().equals(caseId) && b.stage() == BindingStage.HELD) {
                released.add(b.unitId());
                it.remove();
            }
        }
        return List.copyOf(released);
    }

    private static void removeAlertsByCode(CaseState cs, String code) {
        cs.alerts.removeIf(a -> a.code().equals(code));
    }
}
