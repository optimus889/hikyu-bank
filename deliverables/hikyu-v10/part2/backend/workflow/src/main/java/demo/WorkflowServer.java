package demo;

import com.fasterxml.jackson.databind.*;
import com.sun.net.httpserver.*;
import java.io.*;
import java.net.*;
import java.nio.file.*;
import java.security.*;
import java.util.*;
import java.util.concurrent.*;
import org.flowable.engine.*;
import org.flowable.engine.delegate.*;
import org.flowable.task.api.Task;

/** Local feasibility runtime. Not a replacement for LCNC UI or a production bank. */
public class WorkflowServer {
  static final ObjectMapper JSON = new ObjectMapper();
  static ProcessEngine engine;
  static Map<String, Identity> tokens = new HashMap<>();
  static Path root;
  static String runId = UUID.randomUUID().toString();
  static final String PAYMENT_POLICY = "payment-tracking-v1";
  static final double PAYMENT_CONFIDENCE = 0.90;
  static final int MIN_KNOWN_TOKENS = 3;

  record Identity(String id, String role) {}

  static class HttpFailure extends RuntimeException {
    final int code;

    HttpFailure(int c, String m) {
      super(m);
      code = c;
    }
  }

  public static void main(String[] args) throws Exception {
    root =
        Path.of(
            System.getenv()
                .getOrDefault(
                    "V6_ROOT",
                    Path.of("").toAbsolutePath().resolve("../..").normalize().toString()));
    JsonNode cfg =
        JSON.readTree(
            Files.readString(
                Path.of(
                    System.getenv().getOrDefault("V6_TOKENS_PATH", root + "/private/roles.json"))));
    cfg.forEach(
        x ->
            tokens.put(
                x.get("token").asText(),
                new Identity(x.get("id").asText(), x.get("role").asText())));
    JavaDelegate triage =
        x -> {
          try {
            String input =
                JSON.writeValueAsString(Map.of("description", x.getVariable("description")));
            Process p =
                new ProcessBuilder(
                        "python3",
                        System.getenv()
                            .getOrDefault("V6_AI_SCRIPT", root + "/backend/ai/local_classifier.py"))
                    .start();
            p.getOutputStream().write(input.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            p.getOutputStream().close();
            if (!p.waitFor(5, TimeUnit.SECONDS)) {
              p.destroyForcibly();
              throw new IOException("AI timeout");
            }
            String output =
                new String(
                    p.getInputStream().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
            JsonNode result = JSON.readTree(output);
            if (p.exitValue() != 0
                || !result.has("category")
                || !result.has("confidence")
                || !result.path("model_version").asText().equals("synthetic-nb-v1")
                || !result.path("known_tokens").isIntegralNumber()
                || result.path("known_tokens").asInt() < 0
                || !result.path("needs_human_review").asBoolean()
                || !Set.of("card_access", "payment_tracking", "general_support", "unclassified")
                    .contains(result.path("category").asText())
                || !result.path("confidence").isNumber()
                || result.path("confidence").asDouble() < 0
                || result.path("confidence").asDouble() > 1)
              throw new IOException("Invalid model output");
            x.setVariable("aiStatus", "succeeded");
            x.setVariable("aiInput", input);
            x.setVariable("aiResult", output);
            Files.writeString(
                Path.of(System.getenv().getOrDefault("HIKYU_EVIDENCE_DIR", root + "/evidence"))
                    .resolve(
                        "ai-live-"
                            + runId
                            + "-"
                            + x.getProcessInstanceId()
                            + "-"
                            + UUID.randomUUID()
                            + ".json"),
                JSON.writeValueAsString(
                    Map.of(
                        "engine_run_id",
                        runId,
                        "process_instance_id",
                        x.getProcessInstanceId(),
                        "input",
                        JSON.readTree(input),
                        "output",
                        result,
                        "time",
                        java.time.Instant.now().toString())));
          } catch (Exception ex) {
            x.setVariable("aiStatus", "failed");
            throw new BpmnError("AI_FAILURE");
          }
        };
    var pc =
        ProcessEngineConfiguration.createStandaloneProcessEngineConfiguration()
            .setJdbcUrl("jdbc:h2:file:" + root + "/private/workflow;DB_CLOSE_ON_EXIT=FALSE")
            .setJdbcUsername("sa")
            .setJdbcPassword("")
            .setDatabaseSchemaUpdate("true")
            .setAsyncExecutorActivate(true);
    pc.setBeans(
        Map.of(
            "triageDelegate",
            triage,
            "stageListener",
            (org.flowable.task.service.delegate.TaskListener)
                t -> {
                  Object n = t.getVariable("sequence");
                  t.setVariable("sequence", n == null ? 1L : ((Number) n).longValue() + 1);
                  t.setVariable("stateUpdatedAt", java.time.Instant.now().toString());
                },
            "endListener",
            (org.flowable.engine.delegate.ExecutionListener)
                x -> {
                  Object n = x.getVariable("sequence");
                  x.setVariable("sequence", n == null ? 1L : ((Number) n).longValue() + 1);
                  x.setVariable("stateUpdatedAt", java.time.Instant.now().toString());
                }));
    engine = pc.buildProcessEngine();
    engine
        .getRepositoryService()
        .createDeployment()
        .name("Hikyu V6 Transaction Support Review")
        .enableDuplicateFiltering()
        .addClasspathResource("transaction-support.bpmn20.xml")
        .deploy();
    HttpServer server =
        HttpServer.create(
            new InetSocketAddress(
                "127.0.0.1",
                Integer.parseInt(System.getenv().getOrDefault("HIKYU_WORKFLOW_PORT", "8196"))),
            0);
    server.createContext("/", WorkflowServer::handle);
    server.setExecutor(Executors.newFixedThreadPool(4));
    server.start();
    Runtime.getRuntime()
        .addShutdownHook(
            new Thread(
                () -> {
                  server.stop(0);
                  engine.close();
                }));
    System.out.println("V6 workflow API started on loopback port 8096; engine_run_id=" + runId);
  }

  static synchronized void handle(HttpExchange h) throws IOException {
    try {
      if (h.getRequestURI().getPath().equals("/health")) {
        reply(h, 200, Map.of("ready", true));
        return;
      }
      String auth = h.getRequestHeaders().getFirst("Authorization");
      Identity who =
          auth != null && auth.startsWith("Bearer ") ? tokens.get(auth.substring(7)) : null;
      if (who == null) throw new HttpFailure(401, "Authentication required");
      String path = h.getRequestURI().getPath();
      if (path.equals("/requests") && h.getRequestMethod().equals("POST")) {
        if (!Set.of("connector", "requester").contains(who.role()))
          throw new HttpFailure(403, "Submission role required");
        JsonNode b = body(h);
        String bid = text(b, "business_id", 80),
            desc = text(b, "description", 2000),
            owner = who.role().equals("connector") ? text(b, "requester_id", 100) : who.id();
        if (desc.length() < 3) throw new HttpFailure(400, "Description is too short");
        String hash =
            HexFormat.of()
                .formatHex(
                    MessageDigest.getInstance("SHA-256")
                        .digest(JSON.writeValueAsBytes(List.of(owner, desc))));
        var old =
            engine
                .getHistoryService()
                .createHistoricProcessInstanceQuery()
                .processInstanceBusinessKey(bid)
                .list();
        if (!old.isEmpty()) {
          String pid = old.get(0).getId();
          Object previous = historic(pid, "requestHash");
          if (!hash.equals(previous))
            throw new HttpFailure(409, "Idempotency key reused with different input");
          reply(h, 200, status(pid, who));
          return;
        }
        String pid =
            engine
                .getRuntimeService()
                .startProcessInstanceByKey(
                    "transactionSupportReview",
                    bid,
                    new HashMap<>(
                        Map.of(
                            "description",
                            desc,
                            "requesterId",
                            owner,
                            "requestHash",
                            hash,
                            "sequence",
                            1L,
                            "supportDecision",
                            "continue",
                            "resolution",
                            "reject",
                            "reviewTimeout",
                            System.getenv().getOrDefault("V6_REVIEW_TIMEOUT", "PT24H"))))
                .getId();
        reply(h, 201, status(pid, who));
        return;
      }
      String[] parts = path.split("/");
      if (parts.length >= 3 && parts[1].equals("requests")) {
        String pid = parts[2];
        Map<String, Object> before = status(pid, who);
        if (parts.length == 3 && h.getRequestMethod().equals("GET")) {
          checkStatusReader(pid, who, (String) before.get("stage"));
          reply(h, 200, before);
          return;
        }
        if (parts.length == 4 && parts[3].equals("review-audit")
            && h.getRequestMethod().equals("GET")) {
          if (!who.role().equals("connector"))
            throw new HttpFailure(403, "Audit connector required");
          reply(h, 200, paymentAudit(pid));
          return;
        }
        if (parts.length == 4
            && parts[3].equals("decision")
            && h.getRequestMethod().equals("POST")) {
          Task t = engine.getTaskService().createTaskQuery().processInstanceId(pid).singleResult();
          if (t == null) throw new HttpFailure(409, "Process already ended");
          String key = t.getTaskDefinitionKey();
          String required =
              switch (key) {
                case "agentReview", "manualTriage" -> "service_agent";
                case "reviewerReview" -> "reviewer";
                case "supervisorReview", "paymentReview" -> "supervisor";
                default -> "requester";
              };
          if (!required.equals(who.role())
              || key.equals("requesterCorrection")
                  && !who.id().equals(historic(pid, "requesterId")))
            throw new HttpFailure(403, "Task role or ownership mismatch");
          boolean finalReview = Set.of("reviewerReview", "supervisorReview", "paymentReview").contains(key);
          if (key.equals("paymentReview") && !who.id().equals(t.getAssignee()))
            throw new HttpFailure(403, "This exception is assigned to a different specialist");
          if (finalReview
              && who.id().equals(historic(pid, "serviceActor")))
            throw new HttpFailure(403, "Independent review required");
          JsonNode b = body(h);
          long expected = b.path("expected_sequence").asLong(-1),
              seq = ((Number) historic(pid, "sequence")).longValue();
          if (expected != seq) throw new HttpFailure(409, "Stale task version");
          String decision = text(b, "decision", 20), comment = text(b, "comment", 2000);
          Map<String, Object> vars = new HashMap<>();
          vars.put("sequence", seq + 1);
          vars.put("lastComment", comment);
          vars.put("lastActor", who.id());
          Set<String> allowed =
              key.equals("agentReview")
                  ? Set.of("continue", "return", "reject", "specialist")
                  : finalReview
                      ? Set.of("complete", "reject")
                      : Set.of("continue");
          if (!allowed.contains(decision)) throw new HttpFailure(400, "Unsupported decision");
          if (key.equals("agentReview")) {
            vars.put("supportDecision", decision);
            vars.put("serviceActor", who.id());
            if (Set.of("continue", "specialist").contains(decision))
              routePayment(pid, who, decision, vars);
          } else if (finalReview) {
            vars.put("resolution", decision);
            if (key.equals("paymentReview"))
              vars.put("paymentDecision", decision);
          }
          if (key.equals("requesterCorrection"))
            vars.put("description", text(b, "description", 2000));
          engine.getIdentityService().setAuthenticatedUserId(who.id());
          try {
            if (!key.equals("paymentReview"))
              engine.getTaskService().claim(t.getId(), who.id());
            engine.getTaskService().complete(t.getId(), vars);
          } finally {
            engine.getIdentityService().setAuthenticatedUserId(null);
          }
          reply(h, 200, status(pid, who));
          return;
        }
      }
      throw new HttpFailure(404, "Unknown endpoint");
    } catch (HttpFailure f) {
      reply(h, f.code, Map.of("error", f.getMessage()));
    } catch (Exception ex) {
      reply(h, 500, Map.of("error", "Workflow operation failed"));
    }
  }

  static void routePayment(String pid, Identity agent, String decision, Map<String, Object> vars)
      throws IOException {
    String aiStatus = Objects.toString(historic(pid, "aiStatus"), "unavailable");
    JsonNode ai = "succeeded".equals(aiStatus)
        ? JSON.readTree((String) historic(pid, "aiResult"))
        : JSON.createObjectNode();
    boolean manual = "specialist".equals(decision);
    boolean payment =
        "payment_tracking".equals(ai.path("category").asText())
            && ai.path("confidence").asDouble() >= PAYMENT_CONFIDENCE
            && ai.path("known_tokens").asInt() >= MIN_KNOWN_TOKENS;
    if (!manual && !payment) return;

    // A role match alone is insufficient. Assign to the generated Saltcorn supervisor account.
    var candidates = tokens.values().stream()
        .filter(identity -> identity.role().equals("supervisor") &&
            identity.id().matches("sc-user-[1-9][0-9]*"))
        .map(Identity::id).distinct().toList();
    if (candidates.size() != 1)
      throw new HttpFailure(503, "Payment specialist assignment is unavailable");
    var receipt = JSON.createObjectNode();
    receipt.put("policy", PAYMENT_POLICY);
    receipt.put("reason", manual ? "agent_referral" : "ai_payment_tracking");
    receipt.put("agent", agent.id());
    receipt.put("ai_status", aiStatus);
    if (ai.hasNonNull("category")) {
      receipt.put("ai_category", ai.path("category").asText());
      receipt.put("ai_confidence", ai.path("confidence").asDouble());
      receipt.put("ai_model", ai.path("model_version").asText());
    }
    vars.put("supportDecision", "specialist");
    vars.put("paymentAssignee", candidates.get(0));
    vars.put("paymentRouting", JSON.writeValueAsString(receipt));
  }

  static Map<String, Object> paymentAudit(String pid) throws IOException {
    Object routing = historic(pid, "paymentRouting");
    if (routing == null) return Map.of("routed", false);
    var task = engine.getHistoryService().createHistoricTaskInstanceQuery()
        .processInstanceId(pid).taskDefinitionKey("paymentReview").singleResult();
    if (task == null) throw new HttpFailure(503, "Payment audit is temporarily unavailable");
    var audit = new LinkedHashMap<String, Object>();
    audit.put("routed", true);
    audit.put("routing", JSON.readTree((String) routing));
    audit.put("assignee", task.getAssignee());
    audit.put("assigned_at", task.getCreateTime().toInstant().toString());
    Object decision = historic(pid, "paymentDecision");
    audit.put("decision", decision);
    audit.put("decided_at", decision == null ? null : task.getEndTime().toInstant().toString());
    return audit;
  }

  static Object historic(String pid, String name) {
    var v =
        engine
            .getHistoryService()
            .createHistoricVariableInstanceQuery()
            .processInstanceId(pid)
            .variableName(name)
            .singleResult();
    return v == null ? null : v.getValue();
  }

  static Map<String, Object> status(String pid, Identity who) {
    var p =
        engine
            .getHistoryService()
            .createHistoricProcessInstanceQuery()
            .processInstanceId(pid)
            .singleResult();
    if (p == null) throw new HttpFailure(404, "Unknown request");
    Object owner = historic(pid, "requesterId");
    if (who.role().equals("requester") && !who.id().equals(owner))
      throw new HttpFailure(403, "Record ownership mismatch");
    Task t = engine.getTaskService().createTaskQuery().processInstanceId(pid).singleResult();
    String stage = t == null ? p.getEndActivityId() : t.getTaskDefinitionKey();
    Map<String, Object> out = new LinkedHashMap<>();
    out.put("business_id", p.getBusinessKey());
    out.put("process_instance_id", pid);
    out.put("stage", stage);
    out.put("sequence", historic(pid, "sequence"));
    out.put("requester_id", owner);
    out.put("ai_status", historic(pid, "aiStatus"));
    out.put("ai_result", historic(pid, "aiResult"));
    out.put("last_actor", historic(pid, "lastActor"));
    out.put("last_comment", historic(pid, "lastComment"));
    out.put("updated_at", historic(pid, "stateUpdatedAt"));
    return out;
  }

  static void checkStatusReader(String pid, Identity who, String stage) throws IOException {
    if (Set.of("connector", "requester").contains(who.role())) return;
    boolean allowed =
        switch (stage) {
          case "manualTriage", "agentReview" -> who.role().equals("service_agent");
          case "reviewerReview" -> who.role().equals("reviewer");
          case "supervisorReview" -> who.role().equals("supervisor");
          case "paymentReview", "completed", "rejected" ->
              who.role().equals("supervisor") && who.id().equals(paymentAudit(pid).get("assignee"));
          default -> false;
        };
    if (!allowed) throw new HttpFailure(403, "Workflow status is outside the caller's scope");
  }

  static JsonNode body(HttpExchange h) throws IOException {
    byte[] b = h.getRequestBody().readNBytes(8193);
    if (b.length > 8192) throw new HttpFailure(413, "Payload too large");
    try {
      return JSON.readTree(b);
    } catch (Exception ex) {
      throw new HttpFailure(400, "Invalid JSON");
    }
  }

  static String text(JsonNode b, String key, int max) {
    String v = b == null || !b.path(key).isTextual() ? "" : b.path(key).asText().trim();
    if (v.isEmpty() || v.length() > max) throw new HttpFailure(400, "Invalid " + key);
    return v;
  }

  static void reply(HttpExchange h, int code, Object data) throws IOException {
    byte[] b = JSON.writeValueAsBytes(data);
    h.getResponseHeaders().set("Content-Type", "application/json");
    h.getResponseHeaders().set("Cache-Control", "no-store");
    h.sendResponseHeaders(code, b.length);
    h.getResponseBody().write(b);
    h.close();
  }
}
