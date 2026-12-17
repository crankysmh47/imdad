package pk.edu.imdad.state;

import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import pk.edu.imdad.model.CanonicalHash;
import pk.edu.imdad.model.CompiledPolicy;
import pk.edu.imdad.model.DomainException;
import pk.edu.imdad.model.ErrorCode;
import pk.edu.imdad.model.PolicyRuleMeta;
import pk.edu.imdad.model.PolicySummary;

/**
 * Mutable encapsulated ADT holding active and historical compiled policies indexed by SHA-256 hash.
 */
public final class PolicyCatalog {
    private final LinkedHashMap<String, CompiledPolicy> policiesByHash = new LinkedHashMap<>();
    private String activeHash;

    /**
     * Constructs a policy catalog initialized with a valid active compiled policy.
     *
     * <p>Precondition: {@code initialPolicy} is non-null and internally consistent.
     * <p>Postcondition: {@code active()} equals {@code initialPolicy} and {@code checkRep()} holds.
     *
     * @param initialPolicy initial active policy
     * @throws NullPointerException if {@code initialPolicy} is null
     */
    public PolicyCatalog(CompiledPolicy initialPolicy) {
        Objects.requireNonNull(initialPolicy, "initialPolicy");
        this.policiesByHash.put(initialPolicy.hash(), initialPolicy);
        this.activeHash = initialPolicy.hash();
        assert checkRep();
    }

    private PolicyCatalog(PolicyCatalog source) {
        this.policiesByHash.putAll(source.policiesByHash);
        this.activeHash = source.activeHash;
        assert checkRep();
    }

    private boolean checkRep() {
        if (activeHash == null || !policiesByHash.containsKey(activeHash)) {
            return false;
        }
        for (Map.Entry<String, CompiledPolicy> e : policiesByHash.entrySet()) {
            CompiledPolicy p = e.getValue();
            if (p == null || e.getKey() == null) {
                return false;
            }
            String expected = CanonicalHash.sha256NormalizedLf(p.normalizedSource());
            if (!e.getKey().equals(expected) || !p.hash().equals(expected)) {
                return false;
            }
            List<PolicyRuleMeta> rules = p.rules();
            if (rules.isEmpty() || rules.size() > 128) {
                return false;
            }
            Set<String> names = new HashSet<>();
            PolicyRuleMeta prev = null;
            for (PolicyRuleMeta r : rules) {
                if (!names.add(r.name().toLowerCase(Locale.ROOT))) {
                    return false;
                }
                if (prev != null) {
                    if (r.priority() > prev.priority()) {
                        return false;
                    }
                    if (r.priority() == prev.priority() && r.sourceIndex() <= prev.sourceIndex()) {
                        return false;
                    }
                }
                prev = r;
            }
        }
        return true;
    }

    /**
     * Returns an independent copy of this catalog for candidate cycle execution.
     *
     * <p>Precondition: {@code checkRep()} holds.
     * <p>Postcondition: modifications to the copy do not affect this catalog.
     *
     * @return deep copy of {@code PolicyCatalog}
     */
    public PolicyCatalog copy() {
        assert checkRep();
        try {
            return new PolicyCatalog(this);
        } finally {
            assert checkRep();
        }
    }

    /**
     * Returns the currently active compiled policy.
     *
     * <p>Precondition: {@code checkRep()} holds.
     * <p>Postcondition: catalog state is unchanged.
     *
     * @return active policy
     */
    public CompiledPolicy active() {
        assert checkRep();
        try {
            return policiesByHash.get(activeHash);
        } finally {
            assert checkRep();
        }
    }

    /**
     * Returns an immutable summary of the active policy.
     *
     * <p>Precondition: {@code checkRep()} holds.
     * <p>Postcondition: catalog state is unchanged.
     *
     * @return active policy summary
     */
    public PolicySummary activeSummary() {
        assert checkRep();
        try {
            return policiesByHash.get(activeHash).summary();
        } finally {
            assert checkRep();
        }
    }

    /**
     * Activates a replacement policy when {@code expectedHash} matches the active policy hash.
     *
     * <p>Precondition: {@code candidate} and {@code expectedHash} are non-null.
     * <p>Postcondition: if {@code expectedHash} mismatches, throws 409 without changing state;
     * otherwise stores {@code candidate} and sets it active.
     *
     * @param candidate compiled replacement policy
     * @param expectedHash expected current hash
     * @return true if the active policy hash changed, false for same-hash no-op
     * @throws DomainException with {@link ErrorCode#STALE_POLICY_HASH} if {@code expectedHash} mismatches
     */
    public boolean activate(CompiledPolicy candidate, String expectedHash) {
        assert checkRep();
        try {
            Objects.requireNonNull(candidate, "candidate");
            Objects.requireNonNull(expectedHash, "expectedHash");
            if (!activeHash.equals(expectedHash)) {
                throw new DomainException(
                        ErrorCode.STALE_POLICY_HASH,
                        "Expected policy hash " + expectedHash + " does not match active " + activeHash,
                        "expectedHash"
                );
            }
            if (activeHash.equals(candidate.hash())) {
                return false;
            }
            policiesByHash.putIfAbsent(candidate.hash(), candidate);
            activeHash = candidate.hash();
            return true;
        } finally {
            assert checkRep();
        }
    }

    /**
     * Checks whether {@code hash} is known in this catalog.
     *
     * <p>Precondition: {@code checkRep()} holds.
     * <p>Postcondition: catalog state is unchanged.
     *
     * @param hash SHA-256 hex digest
     * @return true if stored in catalog
     */
    public boolean containsHash(String hash) {
        assert checkRep();
        try {
            return hash != null && policiesByHash.containsKey(hash);
        } finally {
            assert checkRep();
        }
    }

    /**
     * Returns all stored policies in insertion order for journal export and replay.
     *
     * <p>Precondition: {@code checkRep()} holds.
     * <p>Postcondition: returned list is unmodifiable and catalog state is unchanged.
     *
     * @return immutable list of compiled policies
     */
    public List<CompiledPolicy> allPolicies() {
        assert checkRep();
        try {
            return List.copyOf(policiesByHash.values());
        } finally {
            assert checkRep();
        }
    }
}
