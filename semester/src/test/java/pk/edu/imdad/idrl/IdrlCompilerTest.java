package pk.edu.imdad.idrl;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import pk.edu.imdad.model.Compilation;

class IdrlCompilerTest {

    private final IdrlCompiler compiler = new IdrlCompiler();

    @Test
    void compilesBundledDefaultAndAssignment2Policies() throws Exception {
        String a2 = Files.readString(Path.of("src/test/resources/assignment2.idrl"), StandardCharsets.UTF_8);
        String def = Files.readString(Path.of("src/main/resources/policies/default.idrl"), StandardCharsets.UTF_8);

        Compilation c1 = compiler.compile(a2);
        Compilation c2 = compiler.compile(def);

        Compilation.Success s1 = assertInstanceOf(Compilation.Success.class, c1);
        Compilation.Success s2 = assertInstanceOf(Compilation.Success.class, c2);
        assertEquals(12, s1.policy().rules().size());
        assertEquals(12, s2.policy().rules().size());
    }

    @Test
    void supportsMixedCaseKeywordsCommentsEscapesAndCrlfHashNormalization() {
        String lf = """
                # header comment
                rule Mix_Case priority 50:
                  when tag "crash" and not (place_present)
                  then note "Hash # kept and \\"quote\\" and \\\\ slash" # trailing comment
                """;
        String crlf = lf.replace("\n", "\r\n");

        Compilation.Success s1 = assertInstanceOf(Compilation.Success.class, compiler.compile(lf));
        Compilation.Success s2 = assertInstanceOf(Compilation.Success.class, compiler.compile(crlf));
        assertEquals(s1.policy().hash(), s2.policy().hash());
        assertEquals("Mix_Case", s1.policy().rules().get(0).name());
        PolicyNode node = (PolicyNode) s1.policy().astRoot();
        Effect.Note note = (Effect.Note) node.rules().get(0).effects().get(0);
        assertEquals("Hash # kept and \"quote\" and \\ slash", note.text());
    }

    @Test
    void rejectsLexerAndParserViolationsWholeWithoutPartialSuccess() {
        String[] invalid = {
                "",
                "   # only comment\n",
                "RULE r1 PRIORITY 10: WHEN TAG \"crash\" THEN NOTE \"ok\"\0",
                "RULE r1 PRIORITY 10: WHEN TAG \"crash\" NOTE \"missing THEN\"",
                "RULE r1 PRIORITY 10 WHEN TAG \"crash\" THEN NOTE \"missing colon\"",
                "RULE r1 PRIORITY 10: WHEN TAG \"crash\" THEN NOTE \"a\" NOTE \"missing comma\"",
                "RULE r1 PRIORITY 10: WHEN @bad THEN NOTE \"ok\"",
                "RULE r1 PRIORITY 10: WHEN TAG \"crash\" THEN NOTE \"ok\" GARBAGE",
                "RULE r1 PRIORITY 10: WHEN (TAG \"crash\")) THEN NOTE \"underflow\"",
                "RULE r1 PRIORITY 10: WHEN TAG \"unterminated\" THEN NOTE \"bad \\x escape\""
        };
        for (String src : invalid) {
            Compilation res = compiler.compile(src);
            Compilation.Failure fail = assertInstanceOf(Compilation.Failure.class, res, "Should fail: " + src);
            assertFalse(fail.diagnostics().isEmpty());
            assertTrue(fail.diagnostics().size() <= 20);
        }
    }

    @Test
    void enforcesSizeTokenNestingAndPerRuleOperatorLimits() {
        // > 64 KiB
        StringBuilder huge = new StringBuilder();
        while (huge.toString().getBytes(StandardCharsets.UTF_8).length <= 65536) {
            huge.append("# padding line for size bound test\n");
        }
        huge.append("RULE r1 PRIORITY 10: WHEN TAG \"crash\" THEN NOTE \"ok\"\n");
        assertInstanceOf(Compilation.Failure.class, compiler.compile(huge.toString()));

        // Paren depth 32 ok vs 33 rejected
        String p32 = "(".repeat(32) + "TAG \"crash\"" + ")".repeat(32);
        String p33 = "(".repeat(33) + "TAG \"crash\"" + ")".repeat(33);
        assertInstanceOf(Compilation.Success.class, compiler.compile("RULE r1 PRIORITY 10: WHEN " + p32 + " THEN NOTE \"ok\""));
        assertInstanceOf(Compilation.Failure.class, compiler.compile("RULE r1 PRIORITY 10: WHEN " + p33 + " THEN NOTE \"ok\""));

        // Prefix NOT run 32 ok vs 33 rejected
        String n32 = "NOT ".repeat(32) + "TAG \"crash\"";
        String n33 = "NOT ".repeat(33) + "TAG \"crash\"";
        assertInstanceOf(Compilation.Success.class, compiler.compile("RULE r1 PRIORITY 10: WHEN " + n32 + " THEN NOTE \"ok\""));
        assertInstanceOf(Compilation.Failure.class, compiler.compile("RULE r1 PRIORITY 10: WHEN " + n33 + " THEN NOTE \"ok\""));

        // Combined opening '(' + NOT per rule: 64 ok vs 65 rejected
        String combo64 = "(".repeat(32) + "NOT ".repeat(32) + "TAG \"crash\"" + ")".repeat(32);
        String combo65 = "(".repeat(32) + "NOT ".repeat(33) + "TAG \"crash\"" + ")".repeat(32);
        // Note: n33 fails NOT run too, so test 30 '(' + 35 'NOT' split by parens!
        String split64 = "(".repeat(20) + "NOT ".repeat(22) + "(" + "NOT ".repeat(21) + "TAG \"crash\"" + ")" + ")".repeat(20);
        String split65 = "(".repeat(20) + "NOT ".repeat(22) + "(" + "NOT ".repeat(22) + "TAG \"crash\"" + ")" + ")".repeat(20);
        assertEquals(64, countParensAndNots(split64));
        assertEquals(65, countParensAndNots(split65));
        assertInstanceOf(Compilation.Success.class, compiler.compile("RULE r1 PRIORITY 10: WHEN " + split64 + " THEN NOTE \"ok\""));
        assertInstanceOf(Compilation.Failure.class, compiler.compile("RULE r1 PRIORITY 10: WHEN " + split65 + " THEN NOTE \"ok\""));

        // > 8192 non-EOF tokens (120 rules * 83 tokens = 9960 tokens, <= 128 rules, < 64 KiB)
        StringBuilder manyTokens = new StringBuilder();
        for (int i = 0; i < 120; i++) {
            manyTokens.append("RULE r").append(i).append(" PRIORITY 10: WHEN ");
            for (int j = 0; j < 25; j++) {
                if (j > 0) manyTokens.append(" OR ");
                manyTokens.append("TAG \"crash\"");
            }
            manyTokens.append(" THEN NOTE \"ok\"\n");
        }
        assertInstanceOf(Compilation.Failure.class, compiler.compile(manyTokens.toString()));
    }

    private static int countParensAndNots(String expr) {
        int count = 0;
        for (int i = 0; i < expr.length(); i++) {
            if (expr.charAt(i) == '(') count++;
        }
        int idx = 0;
        while ((idx = expr.indexOf("NOT", idx)) != -1) {
            count++;
            idx += 3;
        }
        return count;
    }

    @Test
    void enforcesSemanticBoundsVocabularyAndUnreachableBranches() {
        String[] badSemantics = {
                // Case-insensitive duplicate rule names
                "RULE Dup PRIORITY 10: WHEN TAG \"crash\" THEN NOTE \"a\"\nRULE dup PRIORITY 20: WHEN TAG \"medical\" THEN NOTE \"b\"",
                // Rule name > 64 chars
                "RULE " + "a".repeat(65) + " PRIORITY 10: WHEN TAG \"crash\" THEN NOTE \"a\"",
                // > 128 rules
                buildManyRules(129),
                // Priority > 1000 and overflow
                "RULE r1 PRIORITY 1001: WHEN TAG \"crash\" THEN NOTE \"a\"",
                "RULE r1 PRIORITY 99999999999999999999: WHEN TAG \"crash\" THEN NOTE \"a\"",
                // Count > 1_000_000 and overflow
                "RULE r1 PRIORITY 10: WHEN AFFECTED >= 1000001 THEN NOTE \"a\"",
                "RULE r1 PRIORITY 10: WHEN AFFECTED == 99999999999999999999 THEN NOTE \"a\"",
                // > 16 effects
                "RULE r1 PRIORITY 10: WHEN TAG \"crash\" THEN " + String.join(", ", java.util.Collections.nCopies(17, "NOTE \"n\"")),
                // Blank note, control char note, > 256 codepoints note
                "RULE r1 PRIORITY 10: WHEN TAG \"crash\" THEN NOTE \"   \"",
                "RULE r1 PRIORITY 10: WHEN TAG \"crash\" THEN NOTE \"bad\tcontrol\"",
                "RULE r1 PRIORITY 10: WHEN TAG \"crash\" THEN NOTE \"" + "x".repeat(257) + "\"",
                // Duplicate ACTION / URGENCY in one rule
                "RULE r1 PRIORITY 10: WHEN TAG \"crash\" THEN ACTION \"clarify\", ACTION \"suggest_dispatch\"",
                "RULE r1 PRIORITY 10: WHEN TAG \"crash\" THEN URGENCY \"unknown\", URGENCY \"prompt_review\"",
                // Bad vocab on unreachable branch (false AND bad)
                "RULE r1 PRIORITY 10: WHEN (TAG \"crash\" AND NOT TAG \"crash\") AND TAG \"CRASH\" THEN NOTE \"ok\"",
                "RULE r1 PRIORITY 10: WHEN TAG \"crash\" AND HAZARD unknown_key IS \"reported\" THEN NOTE \"ok\"",
                "RULE r1 PRIORITY 10: WHEN HAZARD injury IS \"REPORTED\" THEN NOTE \"ok\"",
                "RULE r1 PRIORITY 10: WHEN EVIDENCE \"tags.unknown\" THEN NOTE \"ok\"",
                "RULE r1 PRIORITY 10: WHEN FLAG \"bad_flag\" THEN NOTE \"ok\"",
                "RULE r1 PRIORITY 10: WHEN TAG \"crash\" THEN DISPATCH \"helicopter\"",
                "RULE r1 PRIORITY 10: WHEN TAG \"crash\" THEN ACTION \"auto_launch\"",
                "RULE r1 PRIORITY 10: WHEN TAG \"crash\" THEN URGENCY \"critical\""
        };
        for (String src : badSemantics) {
            Compilation.Failure fail = assertInstanceOf(Compilation.Failure.class, compiler.compile(src), "Expected semantic error: " + src);
            assertFalse(fail.diagnostics().isEmpty());
        }

        // Valid boundaries: priority 0 and 1000, count 0 and 1_000_000, note 256 codepoints with surrogate pairs
        String validBoundary = "RULE r0 PRIORITY 0: WHEN AFFECTED >= 0 AND AFFECTED <= 1000000 THEN NOTE \"" + "😀".repeat(256) + "\"\n"
                + "RULE r1000 PRIORITY 1000: WHEN TAG \"crash\" THEN NOTE \"ok\"";
        assertInstanceOf(Compilation.Success.class, compiler.compile(validBoundary));
    }

    private static String buildManyRules(int count) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < count; i++) {
            sb.append("RULE r").append(i).append(" PRIORITY 10: WHEN TAG \"crash\" THEN NOTE \"ok\"\n");
        }
        return sb.toString();
    }
}
