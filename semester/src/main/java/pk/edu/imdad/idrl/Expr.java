package pk.edu.imdad.idrl;

import java.util.List;
import java.util.Objects;
import pk.edu.imdad.model.Flag;
import pk.edu.imdad.model.Hazard;
import pk.edu.imdad.model.HazardStatus;
import pk.edu.imdad.model.Tag;

/**
 * Sealed AST hierarchy for IDRL boolean condition expressions.
 */
public sealed interface Expr extends IdrlNode permits
        Expr.Or,
        Expr.And,
        Expr.Not,
        Expr.TagIs,
        Expr.HazardIs,
        Expr.CountCompare,
        Expr.PlacePresent,
        Expr.EvidenceHas,
        Expr.FlagSet {

    /**
     * Disjunction of one or more ordered terms evaluated left-to-right with short-circuiting.
     * @param terms ordered operand expressions
     * @param span source span
     */
    record Or(List<Expr> terms, SourceSpan span) implements Expr {
        /** Validates nonempty terms and copies immutably. */
        public Or {
            terms = terms == null ? List.of() : List.copyOf(terms);
            if (terms.isEmpty()) {
                throw new IllegalArgumentException("Or requires at least one term");
            }
            Objects.requireNonNull(span, "span");
        }
    }

    /**
     * Conjunction of one or more ordered terms evaluated left-to-right with short-circuiting.
     * @param terms ordered operand expressions
     * @param span source span
     */
    record And(List<Expr> terms, SourceSpan span) implements Expr {
        /** Validates nonempty terms and copies immutably. */
        public And {
            terms = terms == null ? List.of() : List.copyOf(terms);
            if (terms.isEmpty()) {
                throw new IllegalArgumentException("And requires at least one term");
            }
            Objects.requireNonNull(span, "span");
        }
    }

    /**
     * Logical negation of an inner expression.
     * @param inner negated sub-expression
     * @param span source span
     */
    record Not(Expr inner, SourceSpan span) implements Expr {
        /** Validates non-null inner expression and span. */
        public Not {
            Objects.requireNonNull(inner, "inner");
            Objects.requireNonNull(span, "span");
        }
    }

    /**
     * Predicate checking exact membership of a validated {@link Tag}.
     * @param tag target tag
     * @param span source span
     */
    record TagIs(Tag tag, SourceSpan span) implements Expr {
        /** Validates non-null tag and span. */
        public TagIs {
            Objects.requireNonNull(tag, "tag");
            Objects.requireNonNull(span, "span");
        }
    }

    /**
     * Predicate checking exact equality of a hazard's status.
     * @param hazard hazard dimension
     * @param status expected status
     * @param span source span
     */
    record HazardIs(Hazard hazard, HazardStatus status, SourceSpan span) implements Expr {
        /** Validates non-null fields. */
        public HazardIs {
            Objects.requireNonNull(hazard, "hazard");
            Objects.requireNonNull(status, "status");
            Objects.requireNonNull(span, "span");
        }
    }

    /**
     * Predicate comparing {@code affected} count against an integer operand.
     * @param op relational operator
     * @param operand nonnegative comparison operand
     * @param span source span
     */
    record CountCompare(RelOp op, int operand, SourceSpan span) implements Expr {
        /** Validates operator, operand bounds, and span. */
        public CountCompare {
            Objects.requireNonNull(op, "op");
            if (operand < 0 || operand > 1_000_000) {
                throw new IllegalArgumentException("operand out of range [0, 1000000]");
            }
            Objects.requireNonNull(span, "span");
        }
    }

    /**
     * Predicate checking whether nonblank validated place text is present.
     * @param span source span
     */
    record PlacePresent(SourceSpan span) implements Expr {
        /** Validates non-null span. */
        public PlacePresent {
            Objects.requireNonNull(span, "span");
        }
    }

    /**
     * Predicate checking exact membership of a validated evidence field key.
     * @param field evidence field name
     * @param span source span
     */
    record EvidenceHas(String field, SourceSpan span) implements Expr {
        /** Validates nonblank field and span. */
        public EvidenceHas {
            if (field == null || field.isBlank()) {
                throw new IllegalArgumentException("evidence field must be nonblank");
            }
            Objects.requireNonNull(span, "span");
        }
    }

    /**
     * Predicate checking exact membership of a normalized {@link Flag}.
     * @param flag target flag
     * @param span source span
     */
    record FlagSet(Flag flag, SourceSpan span) implements Expr {
        /** Validates non-null flag and span. */
        public FlagSet {
            Objects.requireNonNull(flag, "flag");
            Objects.requireNonNull(span, "span");
        }
    }
}
