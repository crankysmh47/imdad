package pk.edu.imdad.idrl;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import pk.edu.imdad.model.Action;
import pk.edu.imdad.model.Capability;
import pk.edu.imdad.model.CompiledPolicy;
import pk.edu.imdad.model.Decision;
import pk.edu.imdad.model.Facts;
import pk.edu.imdad.model.Urgency;
import pk.edu.imdad.model.ports.Evaluator;

/**
 * Pure stateless IDRL policy evaluator executing compiled ASTs over normalized facts.
 */
public final class IdrlEvaluator implements Evaluator {
    /**
     * Creates a stateless IDRL evaluator instance.
     */
    public IdrlEvaluator() {
    }

    /**
     * Evaluates all matching rules in descending priority then source order.
     *
     * @param policy compiled policy
     * @param facts normalized facts
     * @param revision positive facts revision
     * @return immutable decision preserving matched rule names, deduplicated resources, and notes
     */
    @Override
    public Decision decide(CompiledPolicy policy, Facts facts, long revision) {
        Objects.requireNonNull(policy, "policy");
        Objects.requireNonNull(facts, "facts");
        if (!(policy.astRoot() instanceof PolicyNode policyNode)) {
            throw new IllegalArgumentException("CompiledPolicy astRoot must be a PolicyNode");
        }

        Action action = null;
        Urgency urgency = null;
        Set<Capability> resources = new LinkedHashSet<>();
        List<String> matchedRules = new ArrayList<>();
        List<String> notes = new ArrayList<>();

        for (RuleNode rule : policyNode.rules()) {
            if (evalExpr(rule.condition(), facts)) {
                matchedRules.add(rule.name());
                for (Effect effect : rule.effects()) {
                    switch (effect) {
                        case Effect.Dispatch d -> resources.add(d.capability());
                        case Effect.SetAction a -> {
                            if (action == null) {
                                action = a.action();
                            }
                        }
                        case Effect.SetUrgency u -> {
                            if (urgency == null) {
                                urgency = u.urgency();
                            }
                        }
                        case Effect.Note n -> notes.add(n.text());
                    }
                }
            }
        }

        return new Decision(
                action != null ? action : Action.CLARIFY,
                urgency != null ? urgency : Urgency.UNKNOWN,
                List.copyOf(resources),
                matchedRules,
                notes,
                policy.hash(),
                revision
        );
    }

    private static boolean evalExpr(Expr expr, Facts facts) {
        return switch (expr) {
            case Expr.Or or -> {
                for (Expr t : or.terms()) {
                    if (evalExpr(t, facts)) {
                        yield true;
                    }
                }
                yield false;
            }
            case Expr.And and -> {
                for (Expr t : and.terms()) {
                    if (!evalExpr(t, facts)) {
                        yield false;
                    }
                }
                yield true;
            }
            case Expr.Not not -> !evalExpr(not.inner(), facts);
            case Expr.TagIs tagIs -> facts.tags().contains(tagIs.tag());
            case Expr.HazardIs haz -> facts.hazards().get(haz.hazard()) == haz.status();
            case Expr.CountCompare cmp -> evalCount(cmp.op(), facts.affected(), cmp.operand());
            case Expr.PlacePresent ignored -> facts.placeText() != null && !facts.placeText().isBlank();
            case Expr.EvidenceHas ev -> facts.evidenceFields().contains(ev.field());
            case Expr.FlagSet fl -> facts.flags().contains(fl.flag());
        };
    }

    private static boolean evalCount(RelOp op, Integer affected, int operand) {
        if (affected == null) {
            return false;
        }
        int val = affected;
        return switch (op) {
            case EQ -> val == operand;
            case NE -> val != operand;
            case GE -> val >= operand;
            case LE -> val <= operand;
            case GT -> val > operand;
            case LT -> val < operand;
        };
    }
}
