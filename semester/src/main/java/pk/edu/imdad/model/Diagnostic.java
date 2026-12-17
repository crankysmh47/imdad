package pk.edu.imdad.model;

/**
 * Structured compiler, parser, or validation diagnostic without HTML or stack traces.
 *
 * @param stage compilation or validation stage (e.g., {@code lexer}, {@code parser}, {@code semantic}, {@code schema})
 * @param code stable diagnostic code
 * @param line one-based line number, or 0 when not line-oriented
 * @param column one-based column number, or 0 when not column-oriented
 * @param token short escaped offending token or path snippet
 * @param message human-readable corrective message
 */
public record Diagnostic(
        String stage,
        String code,
        int line,
        int column,
        String token,
        String message
) {
    /**
     * Validates diagnostic fields and normalizes null strings to empty strings.
     */
    public Diagnostic {
        if (stage == null || stage.isBlank()) {
            throw new IllegalArgumentException("Diagnostic stage must be nonblank");
        }
        if (code == null || code.isBlank()) {
            throw new IllegalArgumentException("Diagnostic code must be nonblank");
        }
        if (line < 0 || column < 0) {
            throw new IllegalArgumentException("Diagnostic line/column must be nonnegative");
        }
        token = token == null ? "" : token;
        message = message == null ? "" : message;
    }
}
