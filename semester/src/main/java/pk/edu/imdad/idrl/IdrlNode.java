package pk.edu.imdad.idrl;

/**
 * Sealed root interface of the immutable IDRL Abstract Syntax Tree.
 */
public sealed interface IdrlNode permits PolicyNode, RuleNode, Expr, Effect {
    /**
     * Returns the source span where this node originated.
     * @return source span
     */
    SourceSpan span();
}
