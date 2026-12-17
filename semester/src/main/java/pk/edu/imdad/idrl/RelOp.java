package pk.edu.imdad.idrl;

/**
 * Relational comparison operators supported for {@code AFFECTED} predicates.
 */
public enum RelOp {
    EQ("=="),
    NE("!="),
    GE(">="),
    LE("<="),
    GT(">"),
    LT("<");

    private final String symbol;

    RelOp(String symbol) {
        this.symbol = symbol;
    }

    /**
     * Returns the operator token text.
     * @return operator string
     */
    public String symbol() {
        return symbol;
    }

    /**
     * Maps an exact operator token string to {@link RelOp}.
     *
     * @param raw operator symbol
     * @return matching operator
     */
    public static RelOp fromSymbol(String raw) {
        for (RelOp op : values()) {
            if (op.symbol.equals(raw)) {
                return op;
            }
        }
        throw new IllegalArgumentException("Unknown relational operator: " + raw);
    }
}
