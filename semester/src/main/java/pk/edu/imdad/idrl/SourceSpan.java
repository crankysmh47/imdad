package pk.edu.imdad.idrl;

/**
 * Immutable source location span recorded on every IDRL AST node.
 *
 * @param line one-based start line
 * @param column one-based start column
 * @param startOffset zero-based inclusive character index
 * @param stopOffset zero-based inclusive character index
 */
public record SourceSpan(int line, int column, int startOffset, int stopOffset) {
    /**
     * Validates source span bounds.
     */
    public SourceSpan {
        if (line < 1 || column < 1) {
            throw new IllegalArgumentException("line and column must be >= 1");
        }
        if (startOffset < 0 || stopOffset < startOffset) {
            throw new IllegalArgumentException("Invalid source offsets");
        }
    }
}
