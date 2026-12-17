package pk.edu.imdad.agent;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import pk.edu.imdad.idrl.Effect;
import pk.edu.imdad.idrl.PolicyNode;
import pk.edu.imdad.idrl.RuleNode;
import pk.edu.imdad.model.CompiledPolicy;
import pk.edu.imdad.model.Decision;
import pk.edu.imdad.model.Facts;
import pk.edu.imdad.model.ports.Evaluator;

/**
 * Agent role responsible for stateless IDRL policy AST evaluation over case facts.
 */
public final class TriageAgent {
    private final Evaluator evaluator;

    /**
     * Constructs a triage agent backed by the given {@link Evaluator}.
     *
     * @param evaluator stateless policy evaluator
     */
    public TriageAgent(Evaluator evaluator) {
        this.evaluator = Objects.requireNonNull(evaluator, "evaluator");
    }

    /**
     * Evaluates the active policy over {@code facts} at {@code revision}.
     *
     * @param policy active compiled policy
     * @param facts normalized facts
     * @param revision case facts revision
     * @return immutable triage decision
     */
    public Decision evaluate(CompiledPolicy policy, Facts facts, long revision) {
        return evaluator.decide(policy, facts, revision);
    }

    /**
     * Returns the highest priority among matched rules in {@code decision} that declare at least
     * one {@code DISPATCH} resource effect, or 0 if none matched.
     *
     * @param decision evaluated decision
     * @param policy active policy
     * @return highest matching resource-producing rule priority, or 0 if none
     */
    public int highestResourcePriority(Decision decision, CompiledPolicy policy) {
        Objects.requireNonNull(decision, "decision");
        Objects.requireNonNull(policy, "policy");
        if (!(policy.astRoot() instanceof PolicyNode node)) {
            return 0;
        }
        Map<String, RuleNode> byName = new HashMap<>();
        for (RuleNode r : node.rules()) {
            byName.put(r.name(), r);
        }
        int best = 0;
        for (String ruleName : decision.rules()) {
            RuleNode r = byName.get(ruleName);
            if (r != null && r.effects().stream().anyMatch(e -> e instanceof Effect.Dispatch)) {
                best = Math.max(best, r.priority());
            }
        }
        return best;
    }
}
