package pk.edu.imdad.model;

import java.util.List;
import java.util.Objects;

/**
 * Typed domain failure carrying a stable {@link ErrorCode}, path, and optional diagnostics.
 */
public final class DomainException extends RuntimeException {
    private final ErrorCode code;
    private final String path;
    private final List<Diagnostic> diagnostics;

    /**
     * Creates a domain exception without extra diagnostics.
     *
     * @param code stable error code
     * @param message descriptive error message
     * @param path field or resource path involved
     */
    public DomainException(ErrorCode code, String message, String path) {
        this(code, message, path, List.of());
    }

    /**
     * Creates a domain exception with structured diagnostics.
     *
     * @param code stable error code
     * @param message descriptive error message
     * @param path field or resource path involved
     * @param diagnostics list of diagnostics (copied immutably)
     */
    public DomainException(ErrorCode code, String message, String path, List<Diagnostic> diagnostics) {
        super(Objects.requireNonNull(message, "message"));
        this.code = Objects.requireNonNull(code, "code");
        this.path = path == null ? "" : path;
        this.diagnostics = diagnostics == null ? List.of() : List.copyOf(diagnostics);
    }

    /**
     * Returns the machine-readable error code.
     * @return error code
     */
    public ErrorCode code() {
        return code;
    }

    /**
     * Returns the offending JSON field or API path.
     * @return path string
     */
    public String path() {
        return path;
    }

    /**
     * Returns immutable diagnostics attached to this failure.
     * @return immutable diagnostic list
     */
    public List<Diagnostic> diagnostics() {
        return diagnostics;
    }
}
