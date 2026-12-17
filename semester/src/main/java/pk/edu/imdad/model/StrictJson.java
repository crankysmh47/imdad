package pk.edu.imdad.model;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.StreamReadFeature;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.MapperFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.fasterxml.jackson.databind.json.JsonMapper;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.EnumSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;

/**
 * Strict JSON parser and serializer enforcing duplicate-key rejection, known-fields-only,
 * and zero scalar type coercion.
 */
public final class StrictJson {
    private static final ObjectMapper STRICT_MAPPER = JsonMapper.builder()
            .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
            .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
            .disable(MapperFeature.ALLOW_COERCION_OF_SCALARS)
            .build();

    private static final ObjectMapper CANONICAL_MAPPER = JsonMapper.builder()
            .enable(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS)
            .build();

    private StrictJson() {
    }

    /**
     * Returns the configured strict Jackson {@link ObjectMapper}.
     * @return strict mapper
     */
    public static ObjectMapper mapper() {
        return STRICT_MAPPER;
    }

    /**
     * Parses raw JSON into a {@link JsonNode} with duplicate-key detection and trailing-token rejection.
     *
     * @param json raw JSON string
     * @return parsed root node
     * @throws DomainException if JSON is null, blank, malformed, or contains duplicate keys
     */
    public static JsonNode parseTree(String json) {
        if (json == null || json.isBlank()) {
            throw new DomainException(ErrorCode.INVALID_JSON, "Request body must be non-empty JSON", "");
        }
        try {
            var parser = STRICT_MAPPER.createParser(json);
            JsonNode node = STRICT_MAPPER.readTree(parser);
            if (node == null || parser.nextToken() != null) {
                throw new DomainException(ErrorCode.INVALID_JSON, "Malformed or trailing JSON content", "");
            }
            return node;
        } catch (DomainException e) {
            throw e;
        } catch (JsonProcessingException e) {
            throw new DomainException(ErrorCode.INVALID_JSON, "Malformed JSON: " + e.getOriginalMessage(), "");
        } catch (Exception e) {
            throw new DomainException(ErrorCode.INVALID_JSON, "Invalid JSON input", "");
        }
    }

    /**
     * Parses a strict JSON event envelope, rejecting duplicate keys, unknown fields,
     * and scalar coercions such as boolean-as-int or string-as-int.
     *
     * @param json raw JSON string
     * @return validated immutable {@link EventEnvelope}
     * @throws DomainException on malformed JSON or contract violation
     */
    public static EventEnvelope parseEvent(String json) {
        JsonNode root = parseTree(json);
        return parseEventNode(root);
    }

    /**
     * Parses a strict JSON object node representing an {@link EventEnvelope}.
     *
     * @param root JSON object node
     * @return validated immutable {@link EventEnvelope}
     * @throws DomainException on contract violation
     */
    public static EventEnvelope parseEventNode(JsonNode root) {
        if (root == null || !root.isObject()) {
            throw new DomainException(ErrorCode.VALIDATION_ERROR, "Event must be a JSON object", "");
        }
        String runId = requireStringField(root, "runId", "runId");
        String eventId = requireStringField(root, "eventId", "eventId");
        String rawType = requireStringField(root, "type", "type");
        EventType type = parseEnum(EventType.class, rawType, "type");

        Set<String> allowedTop = switch (type) {
            case FACTS -> Set.of("runId", "eventId", "type", "caseId", "revision", "data");
            case PIN, APPROVE, CLOSE, RETRY -> Set.of("runId", "eventId", "type", "caseId", "data");
            case AVAILABILITY, TICK -> Set.of("runId", "eventId", "type", "data");
        };
        rejectUnknownFields(root, allowedTop, "");

        String caseId = null;
        if (root.has("caseId")) {
            caseId = requireStringField(root, "caseId", "caseId");
        }
        Long revision = null;
        if (root.has("revision")) {
            revision = requireLongField(root, "revision", "revision");
        }

        JsonNode dataNode = requireObjectField(root, "data", "data");
        EventPayload payload = switch (type) {
            case FACTS -> new EventPayload.FactsPayload(parseFacts(dataNode));
            case PIN -> new EventPayload.PinPayload(parsePin(dataNode));
            case AVAILABILITY -> parseAvailability(dataNode);
            case TICK -> parseTick(dataNode);
            case APPROVE -> parseApprove(dataNode);
            case CLOSE -> parseClose(dataNode);
            case RETRY -> {
                rejectUnknownFields(dataNode, Set.of(), "data");
                yield new EventPayload.RetryPayload();
            }
        };

        String canonicalHash = computeEnvelopePayloadHash(type, caseId, revision, payload);
        return new EventEnvelope(runId, eventId, type, caseId, revision, payload, canonicalHash);
    }

    /**
     * Computes a canonical SHA-256 hash over the normalized typed event contents (ignoring eventId/key order).
     *
     * @param type event type
     * @param caseId optional case ID
     * @param revision optional revision
     * @param payload normalized typed payload
     * @return 64-char lowercase hex SHA-256
     */
    public static String computeEnvelopePayloadHash(EventType type, String caseId, Long revision, EventPayload payload) {
        Map<String, Object> canonical = new TreeMap<>();
        canonical.put("type", type.wire());
        canonical.put("caseId", caseId);
        canonical.put("revision", revision);
        canonical.put("data", canonicalDataMap(payload));
        return CanonicalHash.sha256Hex(canonicalStringify(canonical));
    }

    private static Map<String, Object> canonicalDataMap(EventPayload payload) {
        Map<String, Object> map = new TreeMap<>();
        switch (payload) {
            case EventPayload.FactsPayload f -> {
                Facts facts = f.facts();
                List<String> tags = facts.tags().stream().map(Tag::wire).sorted().toList();
                Map<String, String> hazards = new TreeMap<>();
                facts.hazards().forEach((k, v) -> hazards.put(k.wire(), v.wire()));
                List<String> evidence = facts.evidenceFields().stream().sorted().toList();
                List<String> flags = facts.flags().stream().map(Flag::wire).sorted().toList();
                map.put("tags", tags);
                map.put("hazards", hazards);
                map.put("affected", facts.affected());
                map.put("placeText", facts.placeText());
                map.put("evidenceFields", evidence);
                map.put("flags", flags);
            }
            case EventPayload.PinPayload p -> {
                map.put("zoneId", p.pin().zoneId());
                map.put("lon", p.pin().lon());
                map.put("lat", p.pin().lat());
                map.put("confirmed", p.pin().confirmed());
            }
            case EventPayload.AvailabilityPayload a -> {
                map.put("unitId", a.unitId());
                map.put("serviceable", a.serviceable());
            }
            case EventPayload.TickPayload t -> map.put("seconds", t.seconds());
            case EventPayload.ApprovePayload ap -> {
                map.put("bindingId", ap.bindingId());
                map.put("expectedGeneration", ap.expectedGeneration());
            }
            case EventPayload.ClosePayload c -> map.put("reason", c.reason().wire());
            case EventPayload.RetryPayload ignored -> {
            }
        }
        return map;
    }

    private static Facts parseFacts(JsonNode data) {
        rejectUnknownFields(data, Set.of("tags", "hazards", "affected", "placeText", "evidenceFields", "flags"), "data");

        Set<Tag> tags = EnumSet.noneOf(Tag.class);
        JsonNode tagsNode = requireArrayField(data, "tags", "data.tags");
        for (int i = 0; i < tagsNode.size(); i++) {
            String raw = requireTextNode(tagsNode.get(i), "data.tags[" + i + "]");
            Tag tag = parseEnum(Tag.class, raw, "data.tags[" + i + "]");
            if (!tags.add(tag)) {
                throw new DomainException(ErrorCode.VALIDATION_ERROR, "Duplicate tag: " + raw, "data.tags");
            }
        }

        JsonNode hazardsNode = requireObjectField(data, "hazards", "data.hazards");
        rejectUnknownFields(hazardsNode, Set.of("injury", "fire", "trapped"), "data.hazards");
        EnumMap<Hazard, HazardStatus> hazards = new EnumMap<>(Hazard.class);
        for (Hazard h : Hazard.values()) {
            String raw = requireStringField(hazardsNode, h.wire(), "data.hazards." + h.wire());
            hazards.put(h, parseEnum(HazardStatus.class, raw, "data.hazards." + h.wire()));
        }

        Integer affected = requireNullableIntField(data, "affected", "data.affected");
        String placeText = requireNullableStringField(data, "placeText", "data.placeText");

        Set<String> evidence = new TreeSet<>();
        JsonNode evNode = requireArrayField(data, "evidenceFields", "data.evidenceFields");
        for (int i = 0; i < evNode.size(); i++) {
            String raw = requireTextNode(evNode.get(i), "data.evidenceFields[" + i + "]");
            if (!evidence.add(raw)) {
                throw new DomainException(ErrorCode.VALIDATION_ERROR, "Duplicate evidence field: " + raw, "data.evidenceFields");
            }
        }

        Set<Flag> flags = EnumSet.noneOf(Flag.class);
        JsonNode flagsNode = requireArrayField(data, "flags", "data.flags");
        for (int i = 0; i < flagsNode.size(); i++) {
            String raw = requireTextNode(flagsNode.get(i), "data.flags[" + i + "]");
            Flag flag = parseEnum(Flag.class, raw, "data.flags[" + i + "]");
            if (!flags.add(flag)) {
                throw new DomainException(ErrorCode.VALIDATION_ERROR, "Duplicate flag: " + raw, "data.flags");
            }
        }

        return new Facts(tags, hazards, affected, placeText, evidence, flags);
    }

    private static Pin parsePin(JsonNode data) {
        rejectUnknownFields(data, Set.of("zoneId", "lon", "lat", "confirmed"), "data");
        String zoneId = requireStringField(data, "zoneId", "data.zoneId");
        double lon = requireDoubleField(data, "lon", "data.lon");
        double lat = requireDoubleField(data, "lat", "data.lat");
        boolean confirmed = requireBooleanField(data, "confirmed", "data.confirmed");
        return new Pin(zoneId, lon, lat, confirmed);
    }

    private static EventPayload.AvailabilityPayload parseAvailability(JsonNode data) {
        rejectUnknownFields(data, Set.of("unitId", "serviceable"), "data");
        String unitId = requireStringField(data, "unitId", "data.unitId");
        boolean serviceable = requireBooleanField(data, "serviceable", "data.serviceable");
        return new EventPayload.AvailabilityPayload(unitId, serviceable);
    }

    private static EventPayload.TickPayload parseTick(JsonNode data) {
        rejectUnknownFields(data, Set.of("seconds"), "data");
        int seconds = requireIntField(data, "seconds", "data.seconds");
        return new EventPayload.TickPayload(seconds);
    }

    private static EventPayload.ApprovePayload parseApprove(JsonNode data) {
        rejectUnknownFields(data, Set.of("bindingId", "expectedGeneration"), "data");
        String bindingId = requireStringField(data, "bindingId", "data.bindingId");
        long expectedGeneration = requireLongField(data, "expectedGeneration", "data.expectedGeneration");
        return new EventPayload.ApprovePayload(bindingId, expectedGeneration);
    }

    private static EventPayload.ClosePayload parseClose(JsonNode data) {
        rejectUnknownFields(data, Set.of("reason"), "data");
        String rawReason = requireStringField(data, "reason", "data.reason");
        CloseReason reason = parseEnum(CloseReason.class, rawReason, "data.reason");
        return new EventPayload.ClosePayload(reason);
    }

    /**
     * Rejects any property on {@code obj} outside {@code allowed}.
     *
     * @param obj JSON object node
     * @param allowed allowed property names
     * @param prefix parent path prefix
     */
    public static void rejectUnknownFields(JsonNode obj, Set<String> allowed, String prefix) {
        Iterator<String> names = obj.fieldNames();
        while (names.hasNext()) {
            String field = names.next();
            if (!allowed.contains(field)) {
                String path = prefix.isEmpty() ? field : prefix + "." + field;
                throw new DomainException(ErrorCode.VALIDATION_ERROR, "Unknown field: " + path, path);
            }
        }
    }

    /**
     * Extracts a required non-null JSON object property.
     *
     * @param obj parent object
     * @param field field name
     * @param path full diagnostic path
     * @return object node
     */
    public static JsonNode requireObjectField(JsonNode obj, String field, String path) {
        JsonNode val = obj.get(field);
        if (val == null || !val.isObject()) {
            throw new DomainException(ErrorCode.VALIDATION_ERROR, path + " must be an object", path);
        }
        return val;
    }

    /**
     * Extracts a required non-null JSON array property.
     *
     * @param obj parent object
     * @param field field name
     * @param path full diagnostic path
     * @return array node
     */
    public static JsonNode requireArrayField(JsonNode obj, String field, String path) {
        JsonNode val = obj.get(field);
        if (val == null || !val.isArray()) {
            throw new DomainException(ErrorCode.VALIDATION_ERROR, path + " must be an array", path);
        }
        return val;
    }

    /**
     * Extracts a required non-null strict string property.
     *
     * @param obj parent object
     * @param field field name
     * @param path full diagnostic path
     * @return string value
     */
    public static String requireStringField(JsonNode obj, String field, String path) {
        if (!obj.has(field)) {
            throw new DomainException(ErrorCode.VALIDATION_ERROR, "Missing required field: " + path, path);
        }
        return requireTextNode(obj.get(field), path);
    }

    /**
     * Extracts a required property whose value is either strict {@code null} or strict {@code string}.
     *
     * @param obj parent object
     * @param field field name
     * @param path full diagnostic path
     * @return string or null
     */
    public static String requireNullableStringField(JsonNode obj, String field, String path) {
        if (!obj.has(field)) {
            throw new DomainException(ErrorCode.VALIDATION_ERROR, "Missing required field: " + path, path);
        }
        JsonNode val = obj.get(field);
        if (val.isNull()) {
            return null;
        }
        return requireTextNode(val, path);
    }

    private static String requireTextNode(JsonNode node, String path) {
        if (node == null || !node.isTextual()) {
            throw new DomainException(ErrorCode.VALIDATION_ERROR, path + " must be a string", path);
        }
        return node.textValue();
    }

    /**
     * Extracts a required strict boolean property without coercion.
     *
     * @param obj parent object
     * @param field field name
     * @param path full diagnostic path
     * @return boolean value
     */
    public static boolean requireBooleanField(JsonNode obj, String field, String path) {
        if (!obj.has(field)) {
            throw new DomainException(ErrorCode.VALIDATION_ERROR, "Missing required field: " + path, path);
        }
        JsonNode val = obj.get(field);
        if (!val.isBoolean()) {
            throw new DomainException(ErrorCode.VALIDATION_ERROR, path + " must be a boolean", path);
        }
        return val.booleanValue();
    }

    /**
     * Extracts a required strict integer property fitting in signed 32-bit {@code int}.
     *
     * @param obj parent object
     * @param field field name
     * @param path full diagnostic path
     * @return integer value
     */
    public static int requireIntField(JsonNode obj, String field, String path) {
        long v = requireLongField(obj, field, path);
        if (v < Integer.MIN_VALUE || v > Integer.MAX_VALUE) {
            throw new DomainException(ErrorCode.VALIDATION_ERROR, path + " out of 32-bit integer range", path);
        }
        return (int) v;
    }

    /**
     * Extracts a required property whose value is either strict {@code null} or 32-bit integer.
     *
     * @param obj parent object
     * @param field field name
     * @param path full diagnostic path
     * @return integer or null
     */
    public static Integer requireNullableIntField(JsonNode obj, String field, String path) {
        if (!obj.has(field)) {
            throw new DomainException(ErrorCode.VALIDATION_ERROR, "Missing required field: " + path, path);
        }
        JsonNode val = obj.get(field);
        if (val.isNull()) {
            return null;
        }
        return requireIntField(obj, field, path);
    }

    /**
     * Extracts a required strict integral number fitting in signed 64-bit {@code long}.
     *
     * @param obj parent object
     * @param field field name
     * @param path full diagnostic path
     * @return long value
     */
    public static long requireLongField(JsonNode obj, String field, String path) {
        if (!obj.has(field)) {
            throw new DomainException(ErrorCode.VALIDATION_ERROR, "Missing required field: " + path, path);
        }
        JsonNode val = obj.get(field);
        if (!val.isIntegralNumber() || !val.canConvertToLong()) {
            throw new DomainException(ErrorCode.VALIDATION_ERROR, path + " must be an exact integer", path);
        }
        return val.longValue();
    }

    /**
     * Extracts a required strict finite JSON number as {@code double}.
     *
     * @param obj parent object
     * @param field field name
     * @param path full diagnostic path
     * @return finite double value
     */
    public static double requireDoubleField(JsonNode obj, String field, String path) {
        if (!obj.has(field)) {
            throw new DomainException(ErrorCode.VALIDATION_ERROR, "Missing required field: " + path, path);
        }
        JsonNode val = obj.get(field);
        if (!val.isNumber()) {
            throw new DomainException(ErrorCode.VALIDATION_ERROR, path + " must be a number", path);
        }
        double d = val.doubleValue();
        if (!Double.isFinite(d)) {
            throw new DomainException(ErrorCode.VALIDATION_ERROR, path + " must be finite", path);
        }
        return d;
    }

    private static <E extends Enum<E>> E parseEnum(Class<E> enumType, String raw, String path) {
        try {
            if (enumType == Tag.class) {
                return enumType.cast(Tag.fromWire(raw));
            }
            if (enumType == HazardStatus.class) {
                return enumType.cast(HazardStatus.fromWire(raw));
            }
            if (enumType == Flag.class) {
                return enumType.cast(Flag.fromWire(raw));
            }
            if (enumType == CloseReason.class) {
                return enumType.cast(CloseReason.fromWire(raw));
            }
            if (enumType == EventType.class) {
                return enumType.cast(EventType.fromWire(raw));
            }
            throw new IllegalArgumentException("Unsupported enum " + enumType.getName());
        } catch (IllegalArgumentException e) {
            throw new DomainException(ErrorCode.VALIDATION_ERROR, e.getMessage(), path);
        }
    }

    /**
     * Serializes an object to compact JSON UTF-8 string.
     *
     * @param value object to serialize
     * @return JSON string
     */
    public static String stringify(Object value) {
        try {
            return STRICT_MAPPER.writeValueAsString(value);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("JSON serialization failed", e);
        }
    }

    /**
     * Serializes an object to canonical deterministic JSON (sorted object keys, preserved array order).
     *
     * @param value object to serialize
     * @return canonical JSON string
     */
    public static String canonicalStringify(Object value) {
        try {
            JsonNode tree = CANONICAL_MAPPER.valueToTree(value);
            Object normalized = normalizeNode(tree);
            return CANONICAL_MAPPER.writeValueAsString(normalized);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Canonical JSON serialization failed", e);
        }
    }

    private static Object normalizeNode(JsonNode node) {
        if (node == null || node.isNull()) {
            return null;
        }
        if (node.isObject()) {
            Map<String, Object> sorted = new TreeMap<>();
            var fields = node.fields();
            while (fields.hasNext()) {
                var entry = fields.next();
                sorted.put(entry.getKey(), normalizeNode(entry.getValue()));
            }
            return sorted;
        }
        if (node.isArray()) {
            List<Object> list = new ArrayList<>(node.size());
            for (JsonNode child : node) {
                list.add(normalizeNode(child));
            }
            return list;
        }
        if (node.isBoolean()) {
            return node.booleanValue();
        }
        if (node.isIntegralNumber()) {
            return node.canConvertToLong() ? node.longValue() : node.bigIntegerValue();
        }
        if (node.isNumber()) {
            return node.decimalValue();
        }
        return node.asText();
    }
}
