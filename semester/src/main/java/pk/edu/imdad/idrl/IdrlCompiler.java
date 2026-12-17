package pk.edu.imdad.idrl;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import org.antlr.v4.runtime.BaseErrorListener;
import org.antlr.v4.runtime.CharStreams;
import org.antlr.v4.runtime.CommonTokenStream;
import org.antlr.v4.runtime.ParserRuleContext;
import org.antlr.v4.runtime.RecognitionException;
import org.antlr.v4.runtime.Recognizer;
import org.antlr.v4.runtime.Token;
import pk.edu.imdad.idrl.generated.IdrlBaseVisitor;
import pk.edu.imdad.idrl.generated.IdrlLexer;
import pk.edu.imdad.idrl.generated.IdrlParser;
import pk.edu.imdad.model.Action;
import pk.edu.imdad.model.CanonicalHash;
import pk.edu.imdad.model.Capability;
import pk.edu.imdad.model.Compilation;
import pk.edu.imdad.model.CompiledPolicy;
import pk.edu.imdad.model.Diagnostic;
import pk.edu.imdad.model.Facts;
import pk.edu.imdad.model.Flag;
import pk.edu.imdad.model.Hazard;
import pk.edu.imdad.model.HazardStatus;
import pk.edu.imdad.model.PolicyRuleMeta;
import pk.edu.imdad.model.Tag;
import pk.edu.imdad.model.Urgency;
import pk.edu.imdad.model.ports.PolicyCompiler;

/**
 * ANTLR4-backed IDRL policy compiler enforcing size, nesting, lexical, syntactic, and semantic rules.
 */
public final class IdrlCompiler implements PolicyCompiler {
    /** Maximum policy size in UTF-8 bytes (64 KiB). */
    public static final int MAX_BYTES = 65_536;
    /** Maximum non-EOF tokens per policy. */
    public static final int MAX_TOKENS = 8_192;
    /** Maximum parenthesis nesting depth. */
    public static final int MAX_PAREN_DEPTH = 32;
    /** Maximum consecutive prefix NOT operators. */
    public static final int MAX_NOT_RUN = 32;
    /** Maximum combined opening parens and NOT tokens per rule. */
    public static final int MAX_RULE_COMPLEXITY = 64;
    /** Maximum rules per policy. */
    public static final int MAX_RULES = 128;
    /** Maximum effects per rule. */
    public static final int MAX_EFFECTS_PER_RULE = 16;
    /** Maximum retained compiler diagnostics. */
    public static final int MAX_DIAGNOSTICS = 20;

    /**
     * Creates a stateless IDRL compiler instance.
     */
    public IdrlCompiler() {
    }

    /**
     * Compiles raw UTF-8 policy text into an immutable compiled policy or bounded diagnostics.
     *
     * @param source UTF-8 IDRL policy text
     * @return compilation outcome
     */
    @Override
    public Compilation compile(String source) {
        if (source == null) {
            return new Compilation.Failure(List.of(
                    new Diagnostic("compiler", "NULL_SOURCE", 1, 1, "", "Policy source must not be null")));
        }
        if (source.indexOf('\0') >= 0) {
            return new Compilation.Failure(List.of(
                    new Diagnostic("lexer", "NUL_BYTE", 1, 1, "\\0", "NUL characters are not permitted in IDRL source")));
        }
        byte[] rawBytes = source.getBytes(StandardCharsets.UTF_8);
        if (rawBytes.length > MAX_BYTES) {
            return new Compilation.Failure(List.of(
                    new Diagnostic("compiler", "POLICY_TOO_LARGE", 1, 1, "",
                            "Policy exceeds maximum size of 64 KiB (" + rawBytes.length + " bytes)")));
        }

        String normalized = CanonicalHash.normalizeLf(source);
        if (normalized.isBlank()) {
            return new Compilation.Failure(List.of(
                    new Diagnostic("parser", "EMPTY_POLICY", 1, 1, "", "Policy must declare at least one rule")));
        }

        List<Diagnostic> diagnostics = new ArrayList<>();
        IdrlLexer lexer = new IdrlLexer(CharStreams.fromString(normalized));
        lexer.removeErrorListeners();
        lexer.addErrorListener(new BoundedErrorListener("lexer", diagnostics));

        CommonTokenStream tokens = new CommonTokenStream(lexer);
        tokens.fill();

        List<Token> allTokens = tokens.getTokens();
        int nonEofCount = 0;
        for (Token t : allTokens) {
            if (t.getType() != Token.EOF && t.getChannel() == Token.DEFAULT_CHANNEL) {
                nonEofCount++;
            }
        }
        if (nonEofCount > MAX_TOKENS) {
            addDiag(diagnostics, new Diagnostic("lexer", "TOKEN_LIMIT_EXCEEDED", 1, 1, "",
                    "Policy exceeds maximum of " + MAX_TOKENS + " tokens (" + nonEofCount + ")"));
            return new Compilation.Failure(diagnostics);
        }

        checkPreParseBounds(allTokens, diagnostics);
        if (!diagnostics.isEmpty()) {
            return new Compilation.Failure(diagnostics);
        }

        IdrlParser parser = new IdrlParser(tokens);
        parser.removeErrorListeners();
        parser.addErrorListener(new BoundedErrorListener("parser", diagnostics));
        IdrlParser.PolicyContext tree = parser.policy();

        if (!diagnostics.isEmpty()) {
            return new Compilation.Failure(diagnostics);
        }

        AstBuilder visitor = new AstBuilder(diagnostics);
        IdrlNode root = visitor.visit(tree);
        if (!diagnostics.isEmpty() || !(root instanceof PolicyNode policyNode)) {
            if (diagnostics.isEmpty()) {
                addDiag(diagnostics, new Diagnostic("semantic", "INVALID_POLICY", 1, 1, "", "Invalid policy structure"));
            }
            return new Compilation.Failure(diagnostics);
        }

        List<RuleNode> sortedRules = new ArrayList<>(policyNode.rules());
        sortedRules.sort(Comparator.comparingInt(RuleNode::priority).reversed().thenComparingInt(RuleNode::sourceIndex));
        PolicyNode orderedPolicy = new PolicyNode(sortedRules, policyNode.span());
        List<PolicyRuleMeta> ruleMetas = sortedRules.stream()
                .map(r -> new PolicyRuleMeta(r.name(), r.priority(), r.sourceIndex()))
                .toList();

        String hash = CanonicalHash.sha256Hex(normalized);
        return new Compilation.Success(new CompiledPolicy(normalized, hash, ruleMetas, orderedPolicy));
    }

    private static void checkPreParseBounds(List<Token> tokens, List<Diagnostic> diagnostics) {
        int parenDepth = 0;
        int notRun = 0;
        int ruleCombined = 0;

        for (Token t : tokens) {
            if (t.getChannel() != Token.DEFAULT_CHANNEL || t.getType() == Token.EOF) {
                continue;
            }
            String text = t.getText();
            String upper = text.toUpperCase(Locale.ROOT);
            int line = Math.max(1, t.getLine());
            int col = Math.max(1, t.getCharPositionInLine() + 1);

            if ("RULE".equals(upper)) {
                ruleCombined = 0;
                notRun = 0;
                continue;
            }

            if ("NOT".equals(upper)) {
                notRun++;
                ruleCombined++;
                if (notRun > MAX_NOT_RUN) {
                    addDiag(diagnostics, new Diagnostic("parser", "NOT_RUN_EXCEEDED", line, col, "NOT",
                            "Prefix NOT chain exceeds maximum of " + MAX_NOT_RUN));
                    return;
                }
                if (ruleCombined > MAX_RULE_COMPLEXITY) {
                    addDiag(diagnostics, new Diagnostic("parser", "RULE_COMPLEXITY_EXCEEDED", line, col, "NOT",
                            "Combined '(' and NOT count in rule exceeds " + MAX_RULE_COMPLEXITY));
                    return;
                }
                continue;
            }

            notRun = 0;
            if ("(".equals(text)) {
                parenDepth++;
                ruleCombined++;
                if (parenDepth > MAX_PAREN_DEPTH) {
                    addDiag(diagnostics, new Diagnostic("parser", "PAREN_DEPTH_EXCEEDED", line, col, "(",
                            "Parenthesis nesting depth exceeds maximum of " + MAX_PAREN_DEPTH));
                    return;
                }
                if (ruleCombined > MAX_RULE_COMPLEXITY) {
                    addDiag(diagnostics, new Diagnostic("parser", "RULE_COMPLEXITY_EXCEEDED", line, col, "(",
                            "Combined '(' and NOT count in rule exceeds " + MAX_RULE_COMPLEXITY));
                    return;
                }
            } else if (")".equals(text)) {
                parenDepth--;
                if (parenDepth < 0) {
                    addDiag(diagnostics, new Diagnostic("parser", "PAREN_UNDERFLOW", line, col, ")",
                            "Unexpected closing parenthesis ')'"));
                    return;
                }
            }
        }
    }

    private static void addDiag(List<Diagnostic> diagnostics, Diagnostic diag) {
        if (diagnostics.size() < MAX_DIAGNOSTICS) {
            diagnostics.add(diag);
        }
    }

    private static String escapeToken(String raw) {
        if (raw == null) {
            return "";
        }
        StringBuilder sb = new StringBuilder();
        int limit = Math.min(raw.length(), 40);
        for (int i = 0; i < limit; i++) {
            char c = raw.charAt(i);
            switch (c) {
                case '\n' -> sb.append("\\n");
                case '\r' -> sb.append("\\r");
                case '\t' -> sb.append("\\t");
                case '\0' -> sb.append("\\0");
                default -> sb.append(c);
            }
        }
        if (raw.length() > limit) {
            sb.append("...");
        }
        return sb.toString();
    }

    private static final class BoundedErrorListener extends BaseErrorListener {
        private final String stage;
        private final List<Diagnostic> diagnostics;

        BoundedErrorListener(String stage, List<Diagnostic> diagnostics) {
            this.stage = stage;
            this.diagnostics = diagnostics;
        }

        @Override
        public void syntaxError(
                Recognizer<?, ?> recognizer,
                Object offendingSymbol,
                int line,
                int charPositionInLine,
                String msg,
                RecognitionException e
        ) {
            String tok = offendingSymbol instanceof Token t ? escapeToken(t.getText()) : "";
            String code = "lexer".equals(stage) ? "LEXICAL_ERROR" : "SYNTAX_ERROR";
            addDiag(diagnostics, new Diagnostic(
                    stage,
                    code,
                    Math.max(1, line),
                    Math.max(1, charPositionInLine + 1),
                    tok,
                    msg == null ? "Syntax error" : msg
            ));
        }
    }

    private static final class AstBuilder extends IdrlBaseVisitor<IdrlNode> {
        private final List<Diagnostic> diagnostics;
        private final Set<String> seenRuleNames = new HashSet<>();

        AstBuilder(List<Diagnostic> diagnostics) {
            this.diagnostics = diagnostics;
        }

        private static SourceSpan spanOf(ParserRuleContext ctx) {
            Token start = ctx.getStart();
            Token stop = ctx.getStop();
            int line = start != null ? Math.max(1, start.getLine()) : 1;
            int col = start != null ? Math.max(1, start.getCharPositionInLine() + 1) : 1;
            int s = start != null ? Math.max(0, start.getStartIndex()) : 0;
            int e = stop != null ? Math.max(s, stop.getStopIndex()) : s;
            return new SourceSpan(line, col, s, e);
        }

        private static SourceSpan spanOf(Token tok) {
            int line = tok != null ? Math.max(1, tok.getLine()) : 1;
            int col = tok != null ? Math.max(1, tok.getCharPositionInLine() + 1) : 1;
            int s = tok != null ? Math.max(0, tok.getStartIndex()) : 0;
            int e = tok != null ? Math.max(s, tok.getStopIndex()) : s;
            return new SourceSpan(line, col, s, e);
        }

        private void error(Token tok, String code, String msg) {
            int line = tok != null ? Math.max(1, tok.getLine()) : 1;
            int col = tok != null ? Math.max(1, tok.getCharPositionInLine() + 1) : 1;
            addDiag(diagnostics, new Diagnostic("semantic", code, line, col,
                    tok != null ? escapeToken(tok.getText()) : "", msg));
        }

        private static String decodeString(Token stringToken) {
            String raw = stringToken.getText();
            String inner = raw.substring(1, raw.length() - 1);
            StringBuilder out = new StringBuilder(inner.length());
            for (int i = 0; i < inner.length(); i++) {
                char c = inner.charAt(i);
                if (c == '\\' && i + 1 < inner.length()) {
                    char next = inner.charAt(++i);
                    if (next == '"' || next == '\\') {
                        out.append(next);
                    } else {
                        out.append('\\').append(next);
                    }
                } else {
                    out.append(c);
                }
            }
            return out.toString();
        }

        @Override
        public IdrlNode visitPolicy(IdrlParser.PolicyContext ctx) {
            List<IdrlParser.RuleDeclContext> decls = ctx.ruleDecl();
            if (decls.isEmpty() || decls.size() > MAX_RULES) {
                error(ctx.getStart(), "RULE_COUNT_INVALID",
                        "Policy must contain 1.." + MAX_RULES + " rules (found " + decls.size() + ")");
                return null;
            }
            List<RuleNode> rules = new ArrayList<>(decls.size());
            for (int i = 0; i < decls.size(); i++) {
                RuleNode rule = visitRule(decls.get(i), i);
                if (rule != null) {
                    rules.add(rule);
                }
            }
            if (!diagnostics.isEmpty() || rules.isEmpty()) {
                return null;
            }
            return new PolicyNode(rules, spanOf(ctx));
        }

        private RuleNode visitRule(IdrlParser.RuleDeclContext ctx, int sourceIndex) {
            Token nameTok = ctx.IDENT().getSymbol();
            String name = nameTok.getText();
            if (name.length() > 64) {
                error(nameTok, "RULE_NAME_TOO_LONG", "Rule name exceeds 64 characters");
            }
            String canonicalName = name.toLowerCase(Locale.ROOT);
            if (!seenRuleNames.add(canonicalName)) {
                error(nameTok, "DUPLICATE_RULE_NAME", "Duplicate rule name (case-insensitive): " + name);
            }

            Token prioTok = ctx.NUMBER().getSymbol();
            int priority = parseBoundedInt(prioTok, 0, 1000, "PRIORITY_OUT_OF_RANGE", "Priority must be in 0..1000");

            Expr condition = (Expr) visit(ctx.orExpr());

            List<IdrlParser.EffectContext> effectCtxs = ctx.effect();
            if (effectCtxs.isEmpty() || effectCtxs.size() > MAX_EFFECTS_PER_RULE) {
                error(ctx.getStart(), "EFFECT_COUNT_INVALID",
                        "Rule must have 1.." + MAX_EFFECTS_PER_RULE + " effects");
            }
            List<Effect> effects = new ArrayList<>(effectCtxs.size());
            boolean seenAction = false;
            boolean seenUrgency = false;
            for (IdrlParser.EffectContext eCtx : effectCtxs) {
                Effect eff = (Effect) visit(eCtx);
                if (eff != null) {
                    if (eff instanceof Effect.SetAction) {
                        if (seenAction) {
                            error(eCtx.getStart(), "DUPLICATE_ACTION_EFFECT",
                                    "Rule cannot declare multiple ACTION effects");
                        }
                        seenAction = true;
                    } else if (eff instanceof Effect.SetUrgency) {
                        if (seenUrgency) {
                            error(eCtx.getStart(), "DUPLICATE_URGENCY_EFFECT",
                                    "Rule cannot declare multiple URGENCY effects");
                        }
                        seenUrgency = true;
                    }
                    effects.add(eff);
                }
            }

            if (!diagnostics.isEmpty() || condition == null || effects.isEmpty() || priority < 0) {
                return null;
            }
            return new RuleNode(name, priority, sourceIndex, condition, effects, spanOf(ctx));
        }

        private int parseBoundedInt(Token tok, int min, int max, String code, String msg) {
            try {
                int val = Integer.parseInt(tok.getText());
                if (val < min || val > max) {
                    error(tok, code, msg);
                    return -1;
                }
                return val;
            } catch (NumberFormatException ex) {
                error(tok, code, msg + " (integer overflow)");
                return -1;
            }
        }

        @Override
        public IdrlNode visitOrExpr(IdrlParser.OrExprContext ctx) {
            List<IdrlParser.AndExprContext> parts = ctx.andExpr();
            if (parts.size() == 1) {
                return visit(parts.get(0));
            }
            List<Expr> terms = new ArrayList<>(parts.size());
            for (var p : parts) {
                Expr e = (Expr) visit(p);
                if (e != null) {
                    terms.add(e);
                }
            }
            return terms.isEmpty() ? null : new Expr.Or(terms, spanOf(ctx));
        }

        @Override
        public IdrlNode visitAndExpr(IdrlParser.AndExprContext ctx) {
            List<IdrlParser.NotExprContext> parts = ctx.notExpr();
            if (parts.size() == 1) {
                return visit(parts.get(0));
            }
            List<Expr> terms = new ArrayList<>(parts.size());
            for (var p : parts) {
                Expr e = (Expr) visit(p);
                if (e != null) {
                    terms.add(e);
                }
            }
            return terms.isEmpty() ? null : new Expr.And(terms, spanOf(ctx));
        }

        @Override
        public IdrlNode visitNotExpr(IdrlParser.NotExprContext ctx) {
            if (ctx.notExpr() != null) {
                Expr inner = (Expr) visit(ctx.notExpr());
                return inner == null ? null : new Expr.Not(inner, spanOf(ctx));
            }
            return visit(ctx.atom());
        }

        @Override
        public IdrlNode visitGroupAtom(IdrlParser.GroupAtomContext ctx) {
            return visit(ctx.orExpr());
        }

        @Override
        public IdrlNode visitTagAtom(IdrlParser.TagAtomContext ctx) {
            Token tok = ctx.STRING().getSymbol();
            String val = decodeString(tok);
            try {
                return new Expr.TagIs(Tag.fromWire(val), spanOf(ctx));
            } catch (IllegalArgumentException e) {
                error(tok, "UNKNOWN_TAG", "Unknown tag literal: \"" + val + "\"");
                return null;
            }
        }

        @Override
        public IdrlNode visitHazardAtom(IdrlParser.HazardAtomContext ctx) {
            Token keyTok = ctx.IDENT().getSymbol();
            Token statusTok = ctx.STRING().getSymbol();
            String keyRaw = keyTok.getText();
            String statusRaw = decodeString(statusTok);

            Hazard hazard = null;
            try {
                hazard = Hazard.fromWire(keyRaw);
            } catch (IllegalArgumentException e) {
                error(keyTok, "UNKNOWN_HAZARD", "Unknown hazard key (must be lowercase injury|fire|trapped): " + keyRaw);
            }

            HazardStatus status = null;
            try {
                status = HazardStatus.fromWire(statusRaw);
            } catch (IllegalArgumentException e) {
                error(statusTok, "UNKNOWN_HAZARD_STATUS", "Unknown hazard state: \"" + statusRaw + "\"");
            }
            return (hazard != null && status != null) ? new Expr.HazardIs(hazard, status, spanOf(ctx)) : null;
        }

        @Override
        public IdrlNode visitCountAtom(IdrlParser.CountAtomContext ctx) {
            RelOp op = RelOp.fromSymbol(ctx.relOp().getText());
            Token numTok = ctx.NUMBER().getSymbol();
            int operand = parseBoundedInt(numTok, 0, 1_000_000, "COUNT_OUT_OF_RANGE",
                    "AFFECTED count operand must be in 0..1000000");
            return operand >= 0 ? new Expr.CountCompare(op, operand, spanOf(ctx)) : null;
        }

        @Override
        public IdrlNode visitPlaceAtom(IdrlParser.PlaceAtomContext ctx) {
            return new Expr.PlacePresent(spanOf(ctx));
        }

        @Override
        public IdrlNode visitEvidenceAtom(IdrlParser.EvidenceAtomContext ctx) {
            Token tok = ctx.STRING().getSymbol();
            String field = decodeString(tok);
            if (!Facts.ALLOWED_EVIDENCE_FIELDS.contains(field)) {
                error(tok, "UNKNOWN_EVIDENCE_FIELD", "Unknown evidence field: \"" + field + "\"");
                return null;
            }
            return new Expr.EvidenceHas(field, spanOf(ctx));
        }

        @Override
        public IdrlNode visitFlagAtom(IdrlParser.FlagAtomContext ctx) {
            Token tok = ctx.STRING().getSymbol();
            String val = decodeString(tok);
            try {
                return new Expr.FlagSet(Flag.fromWire(val), spanOf(ctx));
            } catch (IllegalArgumentException e) {
                error(tok, "UNKNOWN_FLAG", "Unknown flag literal: \"" + val + "\"");
                return null;
            }
        }

        @Override
        public IdrlNode visitDispatchEffect(IdrlParser.DispatchEffectContext ctx) {
            Token tok = ctx.STRING().getSymbol();
            String val = decodeString(tok);
            try {
                return new Effect.Dispatch(Capability.fromWire(val), spanOf(ctx));
            } catch (IllegalArgumentException e) {
                error(tok, "UNKNOWN_CAPABILITY", "Unknown capability: \"" + val + "\"");
                return null;
            }
        }

        @Override
        public IdrlNode visitActionEffect(IdrlParser.ActionEffectContext ctx) {
            Token tok = ctx.STRING().getSymbol();
            String val = decodeString(tok);
            try {
                return new Effect.SetAction(Action.fromWire(val), spanOf(ctx));
            } catch (IllegalArgumentException e) {
                error(tok, "UNKNOWN_ACTION", "Unknown action: \"" + val + "\"");
                return null;
            }
        }

        @Override
        public IdrlNode visitUrgencyEffect(IdrlParser.UrgencyEffectContext ctx) {
            Token tok = ctx.STRING().getSymbol();
            String val = decodeString(tok);
            try {
                return new Effect.SetUrgency(Urgency.fromWire(val), spanOf(ctx));
            } catch (IllegalArgumentException e) {
                error(tok, "UNKNOWN_URGENCY", "Unknown urgency: \"" + val + "\"");
                return null;
            }
        }

        @Override
        public IdrlNode visitNoteEffect(IdrlParser.NoteEffectContext ctx) {
            Token tok = ctx.STRING().getSymbol();
            String text = decodeString(tok);
            if (text.isBlank()) {
                error(tok, "BLANK_NOTE", "NOTE text must contain non-whitespace characters");
                return null;
            }
            int cpCount = text.codePointCount(0, text.length());
            if (cpCount > 256) {
                error(tok, "NOTE_TOO_LONG", "NOTE exceeds 256 Unicode code points (" + cpCount + ")");
                return null;
            }
            for (int i = 0; i < text.length(); ) {
                int cp = text.codePointAt(i);
                if (Character.isISOControl(cp)) {
                    error(tok, "NOTE_CONTROL_CHAR", "NOTE must not contain control characters");
                    return null;
                }
                i += Character.charCount(cp);
            }
            return new Effect.Note(text, spanOf(ctx));
        }
    }
}
