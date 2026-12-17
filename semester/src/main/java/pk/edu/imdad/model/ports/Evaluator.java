package pk.edu.imdad.model.ports;

import pk.edu.imdad.model.CompiledPolicy;
import pk.edu.imdad.model.Decision;
import pk.edu.imdad.model.Facts;

/**
 * Pure stateless IDRL policy evaluator over normalized case facts.
 */
public interface Evaluator {
    /**
     * Evaluates all rules in {@code policy} against {@code facts} at {@code revision}.
     *
     * @param policy compiled immutable policy
     * @param facts normalized evidence-backed facts
     * @param revision positive case facts revision
     * @return immutable triage decision preserving rule order and notes
     */
    Decision decide(CompiledPolicy policy, Facts facts, long revision);
}
