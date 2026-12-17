package pk.edu.imdad.model;

import java.util.List;

/**
 * Immutable summary of an active policy exposed inside {@link WorldView}.
 *
 * @param hash SHA-256 hex digest of normalized policy source
 * @param ruleCount number of compiled rules
 * @param rules ordered rule metadata sorted by execution precedence
 */
public record PolicySummary(
        String hash,
        int ruleCount,
        List<PolicyRuleMeta> rules
) {
    /**
     * Validates hash and copies rule metadata immutably.
     */
    public PolicySummary {
        ModelPreconditions.requireSha256Hex(hash, "activePolicy.hash");
        rules = rules == null ? List.of() : List.copyOf(rules);
        if (ruleCount != rules.size() || ruleCount < 1) {
            throw new IllegalArgumentException("ruleCount must match nonempty rules list");
        }
    }
}
