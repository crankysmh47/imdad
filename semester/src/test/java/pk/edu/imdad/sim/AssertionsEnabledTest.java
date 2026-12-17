package pk.edu.imdad.sim;

import static org.junit.jupiter.api.Assertions.assertThrows;

import org.junit.jupiter.api.Test;

class AssertionsEnabledTest {

    @Test
    void jvmAssertionsAreEnabledInMainSurefireProfile() {
        assertThrows(AssertionError.class, () -> {
            assert false : "Expected -ea in Surefire verification profile";
        });
    }
}
