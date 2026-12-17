package pk.edu.imdad.model;

import java.util.List;
import java.util.Objects;

/**
 * Sealed result returned by {@code PolicyCompiler.compile(String)}: either a complete
 * {@link Success} with a compiled policy or a {@link Failure} with structured diagnostics.
 */
public sealed interface Compilation permits Compilation.Success, Compilation.Failure {

    /**
     * Successful compilation containing a complete executable policy.
     * @param policy compiled immutable policy
     */
    record Success(CompiledPolicy policy) implements Compilation {
        /** Validates non-null policy. */
        public Success {
            Objects.requireNonNull(policy, "policy");
        }
    }

    /**
     * Failed compilation containing one or more bounded diagnostics.
     * @param diagnostics non-empty immutable list of diagnostics
     */
    record Failure(List<Diagnostic> diagnostics) implements Compilation {
        /** Copies diagnostics immutably and requires at least one diagnostic. */
        public Failure {
            diagnostics = diagnostics == null ? List.of() : List.copyOf(diagnostics);
            if (diagnostics.isEmpty()) {
                throw new IllegalArgumentException("Compilation failure must include at least one diagnostic");
            }
        }
    }
}
