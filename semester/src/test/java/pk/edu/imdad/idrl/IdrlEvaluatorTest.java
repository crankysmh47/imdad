package pk.edu.imdad.idrl;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import pk.edu.imdad.model.Action;
import pk.edu.imdad.model.Capability;
import pk.edu.imdad.model.Compilation;
import pk.edu.imdad.model.CompiledPolicy;
import pk.edu.imdad.model.Decision;
import pk.edu.imdad.model.Facts;
import pk.edu.imdad.model.Hazard;
import pk.edu.imdad.model.HazardStatus;
import pk.edu.imdad.model.Pin;
import pk.edu.imdad.model.Tag;
import pk.edu.imdad.model.Urgency;

class IdrlEvaluatorTest {

    private final IdrlCompiler compiler = new IdrlCompiler();
    private final IdrlEvaluator evaluator = new IdrlEvaluator();

    private CompiledPolicy compileOk(String source) {
        return assertInstanceOf(Compilation.Success.class, compiler.compile(source)).policy();
    }

    private static Map<Hazard, HazardStatus> hazards(HazardStatus injury, HazardStatus fire, HazardStatus trapped) {
        return Map.of(Hazard.INJURY, injury, Hazard.FIRE, fire, Hazard.TRAPPED, trapped);
    }

    @Test
    void enforcesPrecedenceEqualPriorityTieBreakAndIndependentDefaults() {
        String policySrc = """
                RULE or_and_precedence PRIORITY 50:
                  WHEN TAG "medical" OR TAG "crash" AND HAZARD injury IS "reported"
                  THEN ACTION "suggest_dispatch", DISPATCH "ambulance", NOTE "first-50"
                RULE second_50 PRIORITY 50:
                  WHEN TAG "medical"
                  THEN URGENCY "standard_review", DISPATCH "rescue", DISPATCH "ambulance", NOTE "second-50"
                RULE low_override_ignored PRIORITY 10:
                  WHEN TAG "medical"
                  THEN ACTION "clarify", URGENCY "prompt_review", NOTE "low-10"
                """;
        CompiledPolicy policy = compileOk(policySrc);

        // medical=true, crash=false, injury=unknown => medical OR (false AND false) == true!
        Facts f = new Facts(Set.of(Tag.MEDICAL), hazards(HazardStatus.UNKNOWN, HazardStatus.UNKNOWN, HazardStatus.UNKNOWN),
                null, null, Set.of("tags.medical"), Set.of());
        Decision d = evaluator.decide(policy, f, 1L);

        assertEquals(List.of("or_and_precedence", "second_50", "low_override_ignored"), d.rules());
        assertEquals(Action.SUGGEST_DISPATCH, d.action());
        assertEquals(Urgency.STANDARD_REVIEW, d.urgency());
        assertEquals(List.of(Capability.AMBULANCE, Capability.RESCUE), d.resources());
        assertEquals(List.of("first-50", "second-50", "low-10"), d.notes());

        // When no rule matches: default CLARIFY / UNKNOWN without synthetic rule names
        Facts empty = new Facts(Set.of(), hazards(HazardStatus.UNKNOWN, HazardStatus.UNKNOWN, HazardStatus.UNKNOWN),
                null, null, Set.of(), Set.of());
        Decision dEmpty = evaluator.decide(policy, empty, 2L);
        assertEquals(Action.CLARIFY, dEmpty.action());
        assertEquals(Urgency.UNKNOWN, dEmpty.urgency());
        assertTrue(dEmpty.rules().isEmpty());
        assertTrue(dEmpty.resources().isEmpty());
    }

    @Test
    void nullAffectedMakesAllSixComparisonsFalseAndNotNeqTrue() {
        String src = """
                RULE eq_rule PRIORITY 60: WHEN AFFECTED == 0 THEN NOTE "eq"
                RULE ne_rule PRIORITY 50: WHEN AFFECTED != 1 THEN NOTE "ne"
                RULE ge_rule PRIORITY 40: WHEN AFFECTED >= 0 THEN NOTE "ge"
                RULE le_rule PRIORITY 30: WHEN AFFECTED <= 10 THEN NOTE "le"
                RULE gt_rule PRIORITY 20: WHEN AFFECTED > 0 THEN NOTE "gt"
                RULE lt_rule PRIORITY 10: WHEN AFFECTED < 10 THEN NOTE "lt"
                RULE not_ne_rule PRIORITY 5: WHEN NOT (AFFECTED != 1) THEN NOTE "not_ne"
                """;
        CompiledPolicy policy = compileOk(src);

        Facts nullCount = new Facts(Set.of(), hazards(HazardStatus.UNKNOWN, HazardStatus.UNKNOWN, HazardStatus.UNKNOWN),
                null, null, Set.of(), Set.of());
        Decision dNull = evaluator.decide(policy, nullCount, 1L);
        assertEquals(List.of("not_ne_rule"), dNull.rules());

        Facts countZero = new Facts(Set.of(), hazards(HazardStatus.UNKNOWN, HazardStatus.UNKNOWN, HazardStatus.UNKNOWN),
                0, null, Set.of("affected"), Set.of());
        Decision dZero = evaluator.decide(policy, countZero, 2L);
        assertEquals(List.of("eq_rule", "ne_rule", "ge_rule", "le_rule", "lt_rule"), dZero.rules());
    }

    @Test
    void executionGateBlocksUnconfirmedPinDeniedFireAndActionContradiction() {
        Facts baseFacts = new Facts(Set.of(Tag.CRASH), hazards(HazardStatus.REPORTED, HazardStatus.DENIED, HazardStatus.UNKNOWN),
                1, "Murree Road", Set.of("tags.crash", "hazards.injury", "hazards.fire", "affected", "place_text"), Set.of());
        String hash = "0".repeat(64);
        Pin unconfirmed = new Pin("RWP", 73.06, 33.61, false);
        Pin confirmed = new Pin("RWP", 73.06, 33.61, true);

        Decision dispatchAmb = new Decision(Action.SUGGEST_DISPATCH, Urgency.PROMPT_REVIEW,
                List.of(Capability.AMBULANCE), List.of("crash_with_injury"), List.of(), hash, 1L);

        // No pin or unconfirmed pin blocks holds without POLICY_CONFLICT
        var noPinRes = ExecutionGate.check(dispatchAmb, baseFacts, null, true);
        assertFalse(noPinRes.policyConflict());
        assertFalse(noPinRes.allowHold());

        var unconfRes = ExecutionGate.check(dispatchAmb, baseFacts, unconfirmed, true);
        assertFalse(unconfRes.policyConflict());
        assertFalse(unconfRes.allowHold());

        // Stale facts block holds
        var staleRes = ExecutionGate.check(dispatchAmb, baseFacts, confirmed, false);
        assertFalse(staleRes.allowHold());

        // Confirmed pin permits hold
        var okRes = ExecutionGate.check(dispatchAmb, baseFacts, confirmed, true);
        assertFalse(okRes.policyConflict());
        assertTrue(okRes.allowHold());
        assertEquals(List.of(Capability.AMBULANCE), okRes.permittedCapabilities());

        // Denied fire requesting fire unit => POLICY_CONFLICT
        Decision badFire = new Decision(Action.SUGGEST_DISPATCH, Urgency.PROMPT_REVIEW,
                List.of(Capability.AMBULANCE, Capability.FIRE), List.of("rogue"), List.of(), hash, 1L);
        var fireConflict = ExecutionGate.check(badFire, baseFacts, confirmed, true);
        assertTrue(fireConflict.policyConflict());
        assertFalse(fireConflict.allowHold());
        assertTrue(fireConflict.permittedCapabilities().isEmpty());

        // Clarify/review with resources => POLICY_CONFLICT
        Decision badReview = new Decision(Action.CLARIFY, Urgency.UNKNOWN,
                List.of(Capability.AMBULANCE), List.of("rogue"), List.of(), hash, 1L);
        var reviewConflict = ExecutionGate.check(badReview, baseFacts, confirmed, true);
        assertTrue(reviewConflict.policyConflict());
        assertFalse(reviewConflict.allowHold());
    }
}
