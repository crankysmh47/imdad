package pk.edu.imdad.model.ports;

import pk.edu.imdad.model.Compilation;

/**
 * Compiles raw IDRL policy text into an immutable {@link pk.edu.imdad.model.CompiledPolicy}
 * or structured compiler diagnostics.
 */
public interface PolicyCompiler {
    /**
     * Parses and semantically validates the supplied policy source text.
     *
     * @param source UTF-8 IDRL policy text
     * @return {@link Compilation.Success} on valid input or {@link Compilation.Failure} with diagnostics
     */
    Compilation compile(String source);
}
