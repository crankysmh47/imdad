package pk.edu.imdad.model;

import java.util.List;
import java.util.Objects;

/**
 * Immutable compiled IDRL policy artifact containing normalized source, SHA-256 hash,
 * ordered rule metadata, and an opaque executable policy AST handle.
 *
 * @param normalizedSource LF-normalized UTF-8 policy text
 * @param hash SHA-256 hex digest of {@code normalizedSource}
 * @param rules ordered rule metadata sorted by descending priority then source index
 * @param astRoot opaque immutable policy AST root produced by {@code IdrlCompiler}
 */
public record CompiledPolicy(
        String normalizedSource,
        String hash,
        List<PolicyRuleMeta> rules,
        Object astRoot
) {
    /**
     * Validates policy fields and copies rule metadata immutably.
     */
    public CompiledPolicy {
        if (normalizedSource == null || normalizedSource.isBlank()) {
            throw new IllegalArgumentException("normalizedSource must be nonblank");
        }
        ModelPreconditions.requireSha256Hex(hash, "hash");
        rules = rules == null ? List.of() : List.copyOf(rules);
        if (rules.isEmpty()) {
            throw new IllegalArgumentException("CompiledPolicy must contain at least one rule");
        }
        Objects.requireNonNull(astRoot, "astRoot");
    }

    /**
     * Returns an immutable {@link PolicySummary} projection for snapshots.
     * @return policy summary
     */
    public PolicySummary summary() {
        return new PolicySummary(hash, rules.size(), rules);
    }
}
