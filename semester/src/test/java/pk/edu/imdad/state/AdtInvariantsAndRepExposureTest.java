package pk.edu.imdad.state;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import org.junit.jupiter.api.Test;
import pk.edu.imdad.idrl.IdrlCompiler;
import pk.edu.imdad.model.Binding;
import pk.edu.imdad.model.BindingStage;
import pk.edu.imdad.model.Capability;
import pk.edu.imdad.model.Compilation;
import pk.edu.imdad.model.CompiledPolicy;
import pk.edu.imdad.model.Receipt;
import pk.edu.imdad.model.UnitSnapshot;
import pk.edu.imdad.model.UnitStatus;
import pk.edu.imdad.model.ZoneGraphView;
import pk.edu.imdad.sim.ZoneGraph;

class AdtInvariantsAndRepExposureTest {

    private static CompiledPolicy loadDefault() throws Exception {
        String src = Files.readString(Path.of("src/main/resources/policies/default.idrl"), StandardCharsets.UTF_8);
        return ((Compilation.Success) new IdrlCompiler().compile(src)).policy();
    }

    @Test
    void zoneGraphDefensivelyCopiesAndDetectsRepCorruption() throws Exception {
        Set<String> zones = new HashSet<>(Set.of("Z1", "Z2"));
        List<List<String>> edges = new ArrayList<>();
        edges.add(new ArrayList<>(List.of("Z1", "Z2")));
        Map<String, Integer> innerEta = new HashMap<>(Map.of("Z1", 100, "Z2", 200));
        Map<String, Map<String, Integer>> eta = new HashMap<>();
        eta.put("U1", innerEta);

        ZoneGraph graph = new ZoneGraph(zones, edges, eta);
        ZoneGraphView snap1 = graph.snapshot();

        zones.add("Z3");
        edges.get(0).set(0, "BAD");
        innerEta.put("Z1", 9999);
        eta.clear();

        ZoneGraphView snap2 = graph.snapshot();
        assertEquals(snap1, snap2);
        assertEquals(Set.of("Z1", "Z2"), snap2.zones());
        assertEquals(100, snap2.etaMatrix().get("U1").get("Z1"));
        assertThrows(UnsupportedOperationException.class, () -> snap2.adjacency().get("Z1").add("X"));
        assertThrows(UnsupportedOperationException.class, () -> snap2.etaMatrix().get("U1").put("Z1", 1));

        // Whitebox checkRep failure via asymmetric edge
        Field adjField = ZoneGraph.class.getDeclaredField("adjacency");
        adjField.setAccessible(true);
        @SuppressWarnings("unchecked")
        TreeMap<String, TreeSet<String>> adj = (TreeMap<String, TreeSet<String>>) adjField.get(graph);
        adj.get("Z1").clear();
        Method checkRep = ZoneGraph.class.getDeclaredMethod("checkRep");
        checkRep.setAccessible(true);
        assertFalse((Boolean) checkRep.invoke(graph));
    }

    @Test
    void policyCatalogDefendsAgainstMutationAndDetectsRepCorruption() throws Exception {
        CompiledPolicy p1 = loadDefault();
        PolicyCatalog catalog = new PolicyCatalog(p1);
        assertEquals(p1.hash(), catalog.active().hash());
        assertThrows(UnsupportedOperationException.class, () -> catalog.allPolicies().clear());

        Field f = PolicyCatalog.class.getDeclaredField("activeHash");
        f.setAccessible(true);
        f.set(catalog, "deadbeef".repeat(8));
        Method checkRep = PolicyCatalog.class.getDeclaredMethod("checkRep");
        checkRep.setAccessible(true);
        assertFalse((Boolean) checkRep.invoke(catalog));
    }

    @Test
    void dispatchStateDefendsAgainstMutationAndDetectsRepCorruption() throws Exception {
        List<UnitSnapshot> units = new ArrayList<>();
        units.add(new UnitSnapshot("U1", "RWP", Capability.AMBULANCE, true, UnitStatus.AVAILABLE));
        DispatchState state = new DispatchState(units);
        units.clear();
        assertEquals(1, state.unitSnapshots().size());
        assertThrows(UnsupportedOperationException.class, () -> state.unitSnapshots().clear());

        // Whitebox checkRep failure: insert orphan binding referencing unknown case
        Field bField = DispatchState.class.getDeclaredField("bindings");
        bField.setAccessible(true);
        @SuppressWarnings("unchecked")
        TreeMap<String, Binding> bindings = (TreeMap<String, Binding>) bField.get(state);
        bindings.put("B-1-1", new Binding("B-1-1", "GHOST", "U1", Capability.AMBULANCE,
                BindingStage.ASSIGNED, 0, null, "0".repeat(64), 1L, 100));
        Method checkRep = DispatchState.class.getDeclaredMethod("checkRep");
        checkRep.setAccessible(true);
        assertFalse((Boolean) checkRep.invoke(state));
    }

    @Test
    void eventJournalDefendsAgainstMutationAndDetectsRepCorruption() throws Exception {
        String polHash = "a".repeat(64);
        EventJournal journal = new EventJournal("r1", polHash);
        Receipt r = new Receipt("r1", "e1", 1L, "tick", List.of(), polHash, 10L, false);
        journal.recordCommit(r, "b".repeat(64), List.of());
        assertEquals(1, journal.receiptCount());
        assertThrows(UnsupportedOperationException.class, () -> journal.commands().clear());

        // Whitebox checkRep failure: desynchronize receipts and payloadHashes
        Field phField = EventJournal.class.getDeclaredField("payloadHashes");
        phField.setAccessible(true);
        @SuppressWarnings("unchecked")
        HashMap<String, String> hashes = (HashMap<String, String>) phField.get(journal);
        hashes.clear();
        Method checkRep = EventJournal.class.getDeclaredMethod("checkRep");
        checkRep.setAccessible(true);
        assertFalse((Boolean) checkRep.invoke(journal));
    }
}
