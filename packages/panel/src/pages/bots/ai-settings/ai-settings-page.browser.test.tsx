import { i18n } from "@/i18n";
import "@/style.css";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { createMemoryRouter, Link, RouterProvider, useLocation, useNavigate } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { BotAiSettingsPage } from "./ai-settings-page";
import { DEFAULT_CONFIG, type GlobalAiSelection } from "./types";
import { BeforeLogoutProvider } from "@/components/layout/before-logout";
import type { AiConfigPublic } from "@cos-tool-bot/shared";

function Destination() {
  const location = useLocation();
  return <p>Decision destination {location.search}</p>;
}

function PageHarness() {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <output aria-label="Current query">{location.search}</output>
      <button type="button" onClick={() => navigate(-1)}>
        Test history back
      </button>
      <Link to="/outside">Test link outside</Link>
      <button type="button" onClick={() => navigate("/outside")}>
        Test programmatic outside
      </button>
      <div className="workspace-content mx-auto w-full max-w-[1360px] p-4 sm:p-6 lg:px-7">
        <BotAiSettingsPage />
      </div>
    </>
  );
}

async function renderAiSettings(path: string) {
  const router = createMemoryRouter(
    [
      {
        path: "/bots/:botId/ai",
        element: (
          <BeforeLogoutProvider>
            <PageHarness />
          </BeforeLogoutProvider>
        ),
      },
      { path: "/bots/:botId/debugger", element: <Destination /> },
      { path: "/outside", element: <p>Outside destination</p> },
    ],
    { initialEntries: [path] },
  );
  const rendered = await render(<RouterProvider router={router} />);
  return { rendered, router };
}

const GLOBAL_SELECTION: GlobalAiSelection = {
  revision: "selection-revision-1",
  applyState: "applied",
  displayDefault: "show",
  selection: {
    providerId: "provider-a",
    modelId: "model-a",
    providerLabel: "Provider A",
    modelLabel: "Model A",
  },
  options: [
    {
      id: "provider-a",
      label: "Provider A",
      defaultModelId: "model-a",
      models: [{ id: "model-a", label: "Model A" }],
    },
    {
      id: "provider-b",
      label: "Provider B",
      defaultModelId: "model-b",
      models: [{ id: "model-b", label: "Model B" }],
    },
  ],
};

function requestMethod(input: RequestInfo | URL, init?: RequestInit) {
  return input instanceof Request ? input.method : (init?.method ?? "GET");
}

function stubAiSettingsFetch({
  saveResponse,
  selection,
  config = DEFAULT_CONFIG,
  previewResponse,
}: {
  saveResponse?: () => Promise<Response> | Response;
  selection?: GlobalAiSelection;
  config?: AiConfigPublic;
  previewResponse?: () => Response;
} = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/api/bots/test-id/ai-config")) {
      if (requestMethod(input, init) === "PUT" && saveResponse) return saveResponse();
      return Response.json({ ok: true, data: config, revision: "revision-1" });
    }
    if (url.endsWith("/api/bots/test-id/ai-config/prompt-preview") && previewResponse)
      return previewResponse();
    if (url.endsWith("/api/bots/test-id/ai-selection") && selection) {
      return Response.json({ ok: true, data: selection, canManage: true });
    }
    if (url.endsWith("/api/authz/me")) {
      return Response.json({ data: { member: { role: "owner" } } });
    }
    if (url.endsWith("/api/bots/test-id")) {
      return Response.json({ ok: true, data: { id: "test-id", platform: "telegram" } });
    }
    return Response.json({ ok: false }, { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

test.each([undefined, false])(
  "defaults unified search on and saves its toggled value when stored as %s",
  async (unifiedSearchEnabled) => {
    const config = { ...DEFAULT_CONFIG, unifiedSearchEnabled };
    const expected = unifiedSearchEnabled === false;
    const fetchMock = stubAiSettingsFetch({
      config,
      saveResponse: () =>
        Response.json({
          ok: true,
          data: { ...config, unifiedSearchEnabled: expected },
          revision: "revision-2",
        }),
    });
    await renderAiSettings("/bots/test-id/ai?section=tools");
    const toggle = page.getByRole("switch", { name: "Use unified search" });
    if (unifiedSearchEnabled === false) await expect.element(toggle).not.toBeChecked();
    else await expect.element(toggle).toBeChecked();
    await toggle.click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect.element(page.getByText("All changes saved")).toBeVisible();
    const savedCall = fetchMock.mock.calls.find(
      ([input, init]) => requestMethod(input, init) === "PUT",
    );
    expect(savedCall).toBeDefined();
    expect(JSON.parse(String(savedCall![1]?.body)).unifiedSearchEnabled).toBe(expected);
    if (expected) await expect.element(toggle).toBeChecked();
    else await expect.element(toggle).not.toBeChecked();
  },
);

test.each([undefined, false])(
  "prompt previews include the effective unified search setting when stored as %s",
  async (unifiedSearchEnabled) => {
    const fetchMock = stubAiSettingsFetch({
      config: { ...DEFAULT_CONFIG, unifiedSearchEnabled },
      previewResponse: () =>
        Response.json({
          ok: true,
          data: { fullPrompt: "Synthetic preview", estimatedTokens: 3, trace: null },
        }),
    });
    await renderAiSettings("/bots/test-id/ai?section=tools");
    await expect.element(page.getByRole("switch", { name: "Use unified search" })).toBeVisible();
    await page.getByRole("button", { name: "Preview Prompt", exact: true }).click();
    await expect.element(page.getByRole("dialog", { name: "Prompt Preview" })).toBeVisible();
    await expect.element(page.getByText("Synthetic preview")).toBeVisible();
    const previewCall = fetchMock.mock.calls.find(([input]) =>
      String(input).endsWith("/ai-config/prompt-preview"),
    );
    expect(previewCall).toBeDefined();
    expect(JSON.parse(String(previewCall![1]?.body)).unifiedSearchEnabled).toBe(
      unifiedSearchEnabled !== false,
    );
  },
);

function stubAiSettingsFetchWithDeferredConfig() {
  let resolveConfig!: (response: Response) => void;
  const configResponse = new Promise<Response>((resolve) => {
    resolveConfig = resolve;
  });

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/bots/test-id/ai-config")) return configResponse;
      if (url.endsWith("/api/authz/me")) {
        return Response.json({ data: { member: { role: "owner" } } });
      }
      if (url.endsWith("/api/bots/test-id")) {
        return Response.json({ ok: true, data: { id: "test-id", platform: "telegram" } });
      }
      return Response.json({ ok: false }, { status: 404 });
    }),
  );

  return () =>
    resolveConfig(Response.json({ ok: true, data: DEFAULT_CONFIG, revision: "revision-1" }));
}

beforeEach(async () => {
  await page.viewport(1440, 900);
  await i18n.changeLanguage("en");
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await page.viewport(1440, 900);
});

function stubModelDiscovery(discover?: (providerId: string) => Promise<Response>) {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  let config: AiConfigPublic = {
    ...DEFAULT_CONFIG,
    activeProviderId: "provider-a",
    providers: ["a", "b"].map((id) => ({
      id: `provider-${id}`,
      label: `Provider ${id.toUpperCase()}`,
      baseURL: `https://${id}.example/v1`,
      hasApiKey: true,
      providerFormat: "openai" as const,
      defaultModel: `model-${id}`,
      models: [{ id: `model-${id}` }, { id: "manual-model", temperature: 0.5 }],
      excludedModelIds: ["removed-model"],
    })),
  };
  const discovered: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/ai-config")) {
        if (requestMethod(input, init) === "PUT") {
          const body = JSON.parse(String(init?.body));
          config = {
            ...config,
            providers: body.providers.map((provider: AiConfigPublic["providers"][number]) => ({
              ...provider,
              hasApiKey: true,
            })),
          };
        }
        return Response.json({ ok: true, data: config, revision: "revision-1" });
      }
      if (url.endsWith("/ai-models")) {
        const { providerId } = JSON.parse(String(init?.body));
        discovered.push(providerId);
        return discover
          ? discover(providerId)
          : Response.json({
              ok: true,
              data: [
                { id: `${providerId}-new`, capabilities: [] },
                { id: "removed-model", capabilities: [] },
                { id: "manual-model", capabilities: [] },
              ],
            });
      }
      return Response.json({ ok: false }, { status: 404 });
    }),
  );
  return { discovered, saved: () => config };
}

test.each([
  [1440, 900],
  [390, 844],
])(
  "discovers every provider on entry and remembers removals after saving at %ix%i",
  async (width, height) => {
    await page.viewport(width, height);
    const server = stubModelDiscovery();

    const { rendered, router } = await renderAiSettings("/bots/test-id/ai?section=providers");

    await expect.poll(() => server.discovered.sort()).toEqual(["provider-a", "provider-b"]);
    await expect.element(page.getByText("provider-a-new", { exact: true })).toBeVisible();
    await expect.element(page.getByText("removed-model", { exact: true })).not.toBeInTheDocument();
    await page.getByRole("button", { name: /Provider B/ }).click();
    await expect.element(page.getByText("provider-b-new", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: /Provider A/ }).click();
    await page.getByRole("button", { name: "Remove provider-a-new" }).click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect.element(page.getByText("All changes saved")).toBeVisible();
    expect(server.saved().providers[0]!.excludedModelIds).toEqual([
      "removed-model",
      "provider-a-new",
    ]);
    expect(server.saved().providers[0]!.models).toContainEqual({
      id: "manual-model",
      temperature: 0.5,
    });

    await router.navigate("/bots/test-id/ai?section=replies");
    await expect.element(page.getByPlaceholder("You are a helpful assistant…")).toBeVisible();
    await router.navigate("/bots/test-id/ai?section=providers");
    await expect.poll(() => server.discovered.length).toBe(4);
    await expect.element(page.getByRole("button", { name: "Refresh Models" })).toBeEnabled();
    await expect.element(page.getByText("provider-a-new", { exact: true })).not.toBeInTheDocument();
    await rendered.unmount();
    await renderAiSettings("/bots/test-id/ai?section=providers");
    await expect.poll(() => server.discovered.length).toBe(6);
    await expect.element(page.getByRole("button", { name: "Refresh Models" })).toBeEnabled();
    await expect.element(page.getByText("provider-a-new", { exact: true })).not.toBeInTheDocument();
    await page.getByRole("textbox", { name: "Model IDs to add" }).fill("provider-a-new");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect.element(page.getByText("All changes saved")).toBeVisible();
    expect(server.saved().providers[0]!.excludedModelIds).toEqual(["removed-model"]);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
  },
);

test("preserves a removal made while automatic discovery is still pending", async () => {
  let resolveDiscovery!: (response: Response) => void;
  stubModelDiscovery(async (providerId) =>
    providerId === "provider-a"
      ? new Promise<Response>((resolve) => {
          resolveDiscovery = resolve;
        })
      : Response.json({ ok: true, data: [] }),
  );
  await renderAiSettings("/bots/test-id/ai?section=providers");
  await page.getByRole("button", { name: "Remove manual-model" }).click();
  resolveDiscovery(
    Response.json({
      ok: true,
      data: [
        { id: "manual-model", capabilities: [] },
        { id: "new-model", capabilities: [] },
      ],
    }),
  );
  await expect.element(page.getByText("new-model", { exact: true })).toBeVisible();
  await expect.element(page.getByText("manual-model", { exact: true })).not.toBeInTheDocument();
});

test("shows clean, dirty, saving, and saved states without duplicate saves", async () => {
  let resolveSave!: (response: Response) => void;
  const saveResponse = new Promise<Response>((resolve) => {
    resolveSave = resolve;
  });
  const fetchMock = stubAiSettingsFetch({ saveResponse: () => saveResponse });

  await renderAiSettings("/bots/test-id/ai?section=replies");

  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect.element(page.getByText("All changes saved")).toBeVisible();
  await expect.element(page.getByText("Make a change to enable Save.")).toBeVisible();
  await expect.element(save).toBeDisabled();

  const systemPrompt = page.getByPlaceholder("You are a helpful assistant…");
  await systemPrompt.fill("Keep this draft");
  await expect.element(page.getByText("Unsaved changes", { exact: true })).toBeVisible();
  await expect.element(page.getByText("Changes are ready to save.")).toBeVisible();
  await expect.element(save).toBeEnabled();

  const saveElement = save.element() as HTMLButtonElement;
  await save.click();
  await expect.element(page.getByText("Saving changes…")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Saving…" })).toBeDisabled();
  saveElement.click();
  const putCalls = fetchMock.mock.calls.filter(
    ([input, init]) => requestMethod(input, init) === "PUT",
  );
  expect(putCalls).toHaveLength(1);

  resolveSave(
    Response.json({
      ok: true,
      data: { ...DEFAULT_CONFIG, systemPrompt: "Keep this draft" },
      revision: "revision-2",
    }),
  );
  await expect.element(page.getByText("All changes saved")).toBeVisible();
  await expect.element(save).toBeDisabled();
});

test("keeps a failed save draft and shows a persistent error", async () => {
  await page.viewport(390, 844);
  const longError = `temporary-${"failure".repeat(350)}`;
  stubAiSettingsFetch({
    saveResponse: () => Response.json({ error: longError }, { status: 500 }),
  });
  await renderAiSettings("/bots/test-id/ai?section=replies");

  const systemPrompt = page.getByPlaceholder("You are a helpful assistant…");
  await systemPrompt.fill("Do not clear this draft");
  await page.getByRole("button", { name: "Save", exact: true }).click();

  await expect.element(page.getByText("Action failed")).toBeVisible();
  await expect.element(page.getByText(/Save failed/)).toBeVisible();
  await expect.element(systemPrompt).toHaveValue("Do not clear this draft");
  await expect.element(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled();

  const stickyHeader = page.getByTestId("ai-settings-sticky-header").element() as HTMLElement;
  const errorDetail = page.getByTestId("ai-settings-error-detail").element() as HTMLElement;
  expect(stickyHeader.offsetHeight).toBeLessThan(window.innerHeight / 2);
  expect(errorDetail.scrollWidth).toBeLessThanOrEqual(errorDetail.clientWidth);
});

test("retries runtime apply after reloading an already saved configuration", async () => {
  let putCount = 0;
  let savedOnServer = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/bots/test-id/ai-config")) {
        if (requestMethod(input, init) === "PUT") {
          putCount += 1;
          if (putCount === 1) {
            savedOnServer = true;
            return Response.json(
              { ok: false, code: "saved_apply_failed", error: "Runtime apply failed" },
              { status: 503 },
            );
          }
          return Response.json({
            ok: true,
            data: { ...DEFAULT_CONFIG, systemPrompt: "Saved but not applied" },
            revision: "revision-3",
          });
        }
        return Response.json({
          ok: true,
          data: {
            ...DEFAULT_CONFIG,
            systemPrompt: savedOnServer ? "Saved but not applied" : "",
          },
          revision: savedOnServer ? "revision-2" : "revision-1",
        });
      }
      if (url.endsWith("/api/authz/me")) {
        return Response.json({ data: { member: { role: "owner" } } });
      }
      if (url.endsWith("/api/bots/test-id")) {
        return Response.json({ ok: true, data: { id: "test-id", platform: "telegram" } });
      }
      return Response.json({ ok: false }, { status: 404 });
    }),
  );
  await renderAiSettings("/bots/test-id/ai?section=replies");

  const systemPrompt = page.getByPlaceholder("You are a helpful assistant…");
  await systemPrompt.fill("Saved but not applied");
  await page.getByRole("button", { name: "Save", exact: true }).click();

  await expect.element(page.getByText("Saved · runtime retry needed")).toBeVisible();
  await expect
    .element(page.getByText("Retry applying the saved configuration to the Bot runtime."))
    .toBeVisible();
  await expect.element(systemPrompt).toHaveValue("Saved but not applied");
  await expect.element(page.getByText("Unsaved changes", { exact: true })).not.toBeInTheDocument();
  const retry = page.getByRole("button", { name: "Retry runtime apply" });
  await expect.element(retry).toBeEnabled();

  await retry.click();
  await expect.element(page.getByText("All changes saved")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  expect(putCount).toBe(2);
});

test("clears a runtime apply retry when loading another Bot", async () => {
  let savedOnServer = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/bots/test-id/ai-config")) {
        if (requestMethod(input, init) === "PUT") {
          savedOnServer = true;
          return Response.json(
            { ok: false, code: "saved_apply_failed", error: "Runtime apply failed" },
            { status: 503 },
          );
        }
        return Response.json({
          ok: true,
          data: {
            ...DEFAULT_CONFIG,
            systemPrompt: savedOnServer ? "Saved for the first Bot" : "",
          },
          revision: savedOnServer ? "revision-2" : "revision-1",
        });
      }
      if (url.endsWith("/api/bots/other-id/ai-config")) {
        return Response.json({
          ok: true,
          data: { ...DEFAULT_CONFIG, systemPrompt: "Other Bot configuration" },
          revision: "other-revision-1",
        });
      }
      if (url.endsWith("/api/authz/me")) {
        return Response.json({ data: { member: { role: "owner" } } });
      }
      if (/\/api\/bots\/(?:test-id|other-id)$/.test(url)) {
        return Response.json({
          ok: true,
          data: { id: url.endsWith("other-id") ? "other-id" : "test-id", platform: "telegram" },
        });
      }
      return Response.json({ ok: false }, { status: 404 });
    }),
  );
  const { router } = await renderAiSettings("/bots/test-id/ai?section=replies");

  await page.getByPlaceholder("You are a helpful assistant…").fill("Saved for the first Bot");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.element(page.getByText("Saved · runtime retry needed")).toBeVisible();

  await router.navigate("/bots/other-id/ai?section=replies");
  await expect
    .element(page.getByPlaceholder("You are a helpful assistant…"))
    .toHaveValue("Other Bot configuration");
  await expect.element(page.getByText("All changes saved")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
});

test("discards the live selection draft and unlocks the catalog save state", async () => {
  stubAiSettingsFetch({ selection: GLOBAL_SELECTION });
  await renderAiSettings("/bots/test-id/ai?section=providers");

  await page.getByRole("combobox", { name: "Live reply Provider" }).click();
  await page.getByRole("option", { name: "Provider B" }).click();
  await expect.element(page.getByText("Live selection needs attention")).toBeVisible();
  await expect
    .element(page.getByText("Apply or discard the live selection draft before saving the catalog"))
    .toBeVisible();
  await expect.element(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();

  await page.getByRole("button", { name: "Discard selection draft" }).click();
  await expect.element(page.getByText("All changes saved")).toBeVisible();
  await expect.element(page.getByText("Make a change to enable Save.")).toBeVisible();
  await expect
    .element(page.getByRole("combobox", { name: "Live reply Provider" }))
    .toHaveTextContent("Provider A");
});

/** Keeps one stored config whose revision advances on every write, like the server does. */
function stubRevisionedServer() {
  const provider = (id: string, label: string) => ({
    id,
    label,
    hasApiKey: true,
    baseURL: `https://${id}.example/v1`,
    defaultModel: id.replace("provider", "model"),
    models: [{ id: id.replace("provider", "model") }],
  });
  const server = {
    revision: 1,
    config: {
      ...DEFAULT_CONFIG,
      activeProviderId: "provider-a",
      activeModelId: "model-a",
      providers: [provider("provider-a", "Provider A"), provider("provider-b", "Provider B")],
    } as AiConfigPublic,
    saves: [] as Array<{ status: number; body: Record<string, unknown> }>,
    write(change: Partial<AiConfigPublic>) {
      server.config = { ...server.config, ...change };
      server.revision += 1;
    },
  };
  const revision = () => `revision-${server.revision}`;
  const selection = (): GlobalAiSelection => ({
    ...GLOBAL_SELECTION,
    revision: revision(),
    selection: {
      ...GLOBAL_SELECTION.selection,
      providerId: server.config.activeProviderId!,
      modelId: server.config.activeModelId!,
    },
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = requestMethod(input, init);
      if (url.endsWith("/api/bots/test-id/ai-config")) {
        if (method === "PUT") {
          const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
          if (body.revision !== revision()) {
            server.saves.push({ status: 409, body });
            return Response.json(
              {
                ok: false,
                code: "stale_revision",
                error: "AI configuration changed since it was loaded",
                latest: { data: server.config, revision: revision() },
              },
              { status: 409 },
            );
          }
          server.saves.push({ status: 200, body });
          server.write({ systemPrompt: String(body.systemPrompt) });
        }
        return Response.json({ ok: true, data: server.config, revision: revision() });
      }
      if (url.endsWith("/api/bots/test-id/ai-selection")) {
        if (method === "PATCH") {
          const body = JSON.parse(String(init?.body)) as { providerId: string; modelId: string };
          server.write({ activeProviderId: body.providerId, activeModelId: body.modelId });
          return Response.json({ ok: true, data: { global: selection() } });
        }
        return Response.json({ ok: true, data: selection(), canManage: true });
      }
      if (url.endsWith("/api/authz/me")) {
        return Response.json({ data: { member: { role: "owner" } } });
      }
      if (url.endsWith("/api/bots/test-id")) {
        return Response.json({ ok: true, data: { id: "test-id", platform: "telegram" } });
      }
      return Response.json({ ok: false }, { status: 404 });
    }),
  );
  return server;
}

test("saves a prompt after the live selection was applied on the same page", async () => {
  const server = stubRevisionedServer();
  const { router } = await renderAiSettings("/bots/test-id/ai?section=providers");
  await page.getByRole("combobox", { name: "Live reply Provider" }).click();
  await page.getByRole("option", { name: "Provider B" }).click();
  await page.getByRole("button", { name: "Apply selection" }).click();
  await expect.element(page.getByText("The panel matches the saved selection.")).toBeVisible();

  await router.navigate("/bots/test-id/ai?section=replies");
  await page.getByPlaceholder("You are a helpful assistant…").fill("New prompt");
  await page.getByRole("button", { name: "Save", exact: true }).click();

  await expect.element(page.getByText("All changes saved")).toBeVisible();
  expect(server.saves.map((save) => save.status)).toEqual([409, 200]);
  expect(server.saves[1]?.body).toMatchObject({
    systemPrompt: "New prompt",
    activeProviderId: "provider-b",
  });
  expect(server.config.activeProviderId).toBe("provider-b");
});

test("saves a prompt after the model catalog was synchronized in the background", async () => {
  const server = stubRevisionedServer();
  await renderAiSettings("/bots/test-id/ai?section=replies");
  const systemPrompt = page.getByPlaceholder("You are a helpful assistant…");
  await systemPrompt.fill("New prompt");
  const [first, ...others] = server.config.providers;
  server.write({
    providers: [{ ...first!, models: [...first!.models!, { id: "model-new" }] }, ...others],
  });

  await page.getByRole("button", { name: "Save", exact: true }).click();

  await expect.element(page.getByText("All changes saved")).toBeVisible();
  expect(server.saves.map((save) => save.status)).toEqual([409, 200]);
  expect(server.saves[1]?.body.providers).toMatchObject([
    { id: "provider-a", models: [{ id: "model-a" }, { id: "model-new" }] },
    { id: "provider-b" },
  ]);
});

test("does not overwrite a config edited elsewhere and keeps the draft", async () => {
  const server = stubRevisionedServer();
  await renderAiSettings("/bots/test-id/ai?section=replies");
  const systemPrompt = page.getByPlaceholder("You are a helpful assistant…");
  await systemPrompt.fill("My prompt");
  server.write({ systemPrompt: "Their prompt" });

  await page.getByRole("button", { name: "Save", exact: true }).click();

  await expect.element(page.getByText(/Config was updated elsewhere/).first()).toBeVisible();
  await expect.element(systemPrompt).toHaveValue("My prompt");
  expect(server.saves.map((save) => save.status)).toEqual([409]);
  expect(server.config.systemPrompt).toBe("Their prompt");
});

test("allows query navigation but confirms Link and programmatic pathname changes", async () => {
  stubAiSettingsFetch();
  await renderAiSettings("/bots/test-id/ai?section=replies");

  const systemPrompt = page.getByPlaceholder("You are a helpful assistant…");
  await systemPrompt.fill("Protected draft");

  await page.getByRole("button", { name: /Memory/ }).click();
  await expect.element(page.getByLabelText("Current query")).toHaveTextContent("section=memory");
  await expect
    .element(page.getByRole("alertdialog", { name: "Leave with unsaved changes?" }))
    .not.toBeInTheDocument();
  await page.getByRole("button", { name: /Reply Behavior/ }).click();
  await expect
    .element(page.getByPlaceholder("You are a helpful assistant…"))
    .toHaveValue("Protected draft");

  await page.getByRole("link", { name: "Test link outside" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Leave with unsaved changes?" });
  await expect.element(dialog).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Stay and keep editing" })).toHaveFocus();
  await page.getByRole("button", { name: "Stay and keep editing" }).click();
  await expect
    .element(page.getByPlaceholder("You are a helpful assistant…"))
    .toHaveValue("Protected draft");

  await page.getByRole("button", { name: "Test programmatic outside" }).click();
  await expect.element(dialog).toBeVisible();
  await page.getByRole("button", { name: "Leave without saving" }).click();
  await expect.element(page.getByText("Outside destination")).toBeVisible();
});

test("links Reply Behavior to the debugger engagement tab", async () => {
  stubAiSettingsFetch();

  await renderAiSettings("/bots/test-id/ai?section=replies");

  await page.getByRole("button", { name: /Smart group engagement/ }).click();
  const link = page.getByRole("link", { name: "View decision records" });
  await expect.element(link).toHaveAttribute("href", "/bots/test-id/debugger?tab=engagement");
  await link.click();
  await expect
    .element(page.getByText("Decision destination ?tab=engagement", { exact: true }))
    .toBeVisible();
});

test("finds settings with the keyboard and restores deep links through history", async () => {
  stubAiSettingsFetch();

  await renderAiSettings("/bots/test-id/ai");

  const search = page.getByRole("combobox", { name: "Search settings…" });
  await search.fill("timeouts");
  await expect.element(page.getByRole("option", { name: /Timeouts/ })).toBeVisible();
  await userEvent.keyboard("{Enter}");

  await expect
    .element(page.getByRole("button", { name: /Timeouts/ }))
    .toHaveAttribute("aria-expanded", "true");
  await vi.waitFor(() => {
    expect(document.activeElement?.id).toBe("ai-setting-timeouts-trigger");
  });
  await expect
    .element(page.getByLabelText("Current query"))
    .toHaveTextContent("?section=replies&setting=timeouts");
  await expect.element(page.getByText("Unsaved Changes")).not.toBeInTheDocument();

  await search.fill("embeddings");
  await userEvent.keyboard("{Enter}");
  await expect
    .element(page.getByRole("button", { name: /Embeddings/ }))
    .toHaveAttribute("aria-expanded", "true");
  await expect
    .element(page.getByLabelText("Current query"))
    .toHaveTextContent("?section=memory&setting=embeddings");

  const historyBack = page.getByRole("button", { name: "Test history back" });
  await historyBack.click();
  await expect
    .element(page.getByLabelText("Current query"))
    .toHaveTextContent("?section=replies&setting=timeouts");
  await expect
    .element(page.getByRole("button", { name: /Timeouts/ }))
    .toHaveAttribute("aria-expanded", "true");
  expect(document.activeElement?.textContent).toContain("Test history back");
});

test("finds unified search from another category, focuses its switch and restores its deep link", async () => {
  await i18n.changeLanguage("zh-CN");
  await page.viewport(390, 844);
  stubAiSettingsFetch();
  const { rendered, router } = await renderAiSettings("/bots/test-id/ai?section=memory");

  const search = page.getByRole("combobox", { name: "搜索设置…" });
  await search.fill("统一检索");
  await expect.element(page.getByRole("option", { name: /统一检索/ })).toBeVisible();
  await userEvent.keyboard("{Enter}");

  const toggle = page.getByRole("switch", { name: "使用统一检索" });
  await expect.element(toggle).toBeVisible();
  await expect.element(toggle).toHaveFocus();
  await expect.element(toggle).toHaveAttribute("id", "ai-setting-unified-search-trigger");
  await expect
    .element(page.getByLabelText("Current query"))
    .toHaveTextContent("?section=tools&setting=unified-search");
  await expect.element(toggle).toBeChecked();
  await userEvent.keyboard(" ");
  await expect.element(toggle).not.toBeChecked();

  const deepLink = `/bots/test-id/ai${router.state.location.search}`;
  await rendered.unmount();
  await renderAiSettings(deepLink);
  await expect.element(page.getByRole("switch", { name: "使用统一检索" })).toBeVisible();
  await expect.element(page.getByRole("heading", { name: "统一检索", exact: true })).toBeVisible();
  await expect
    .element(page.getByLabelText("Current query"))
    .toHaveTextContent("?section=tools&setting=unified-search");
  expect(document.getElementById("ai-setting-unified-search")).not.toBeNull();
});

test("does not select a search result while confirming IME input", async () => {
  stubAiSettingsFetch();

  await renderAiSettings("/bots/test-id/ai");

  const search = page.getByRole("combobox", { name: "Search settings…" });
  await search.fill("timeouts");
  const input = document.querySelector<HTMLInputElement>('[name="ai-settings-search"]')!;
  input.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true }),
  );
  await expect.element(search).toHaveValue("timeouts");
  await expect.element(page.getByLabelText("Current query")).not.toHaveTextContent("setting=");
  await expect.element(search).toHaveFocus();

  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByLabelText("Current query")).toHaveTextContent("setting=timeouts");
});

test("shows an empty search state that can be cleared", async () => {
  stubAiSettingsFetch();

  await renderAiSettings("/bots/test-id/ai");

  const search = page.getByRole("combobox", { name: "Search settings…" });
  await search.fill("timeouts");
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect.element(search).toHaveValue("");
  expect(document.activeElement?.getAttribute("name")).toBe("ai-settings-search");

  await search.fill("does-not-exist");
  await expect.element(page.getByText("No matching settings")).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).last().click();
  await expect.element(search).toHaveValue("");
  await expect.element(page.getByText("No matching settings")).not.toBeInTheDocument();
  expect(document.activeElement?.getAttribute("name")).toBe("ai-settings-search");
});

test("keeps the active keyboard result visible inside the result panel", async () => {
  stubAiSettingsFetch();

  await renderAiSettings("/bots/test-id/ai");

  const search = page.getByRole("combobox", { name: "Search settings…" });
  await search.fill("o");
  const input = document.querySelector<HTMLInputElement>('[name="ai-settings-search"]');
  expect(input).not.toBeNull();
  const listboxId = input!.getAttribute("aria-controls");
  expect(listboxId).toBeTruthy();
  const listbox = document.getElementById(listboxId!);
  expect(listbox).not.toBeNull();
  const options = Array.from(listbox!.querySelectorAll<HTMLElement>('[role="option"]'));
  expect(options.length).toBeGreaterThan(12);
  expect(options.every((option) => option.tabIndex === -1)).toBe(true);

  await userEvent.tab();
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Clear search");
  await search.click();
  const pageScrollBefore = window.scrollY;

  await userEvent.keyboard("{ArrowDown}".repeat(12));

  await vi.waitFor(() => {
    const activeOptionId = input!.getAttribute("aria-activedescendant");
    const activeOption = activeOptionId ? document.getElementById(activeOptionId) : null;
    expect(activeOption).not.toBeNull();
    const optionBounds = activeOption!.getBoundingClientRect();
    const listboxBounds = listbox!.getBoundingClientRect();
    expect(optionBounds.top).toBeGreaterThanOrEqual(listboxBounds.top - 1);
    expect(optionBounds.bottom).toBeLessThanOrEqual(listboxBounds.bottom + 1);
  });
  expect(listbox!.scrollTop).toBeGreaterThan(0);
  expect(window.scrollY).toBe(pageScrollBefore);
});

test("normalizes a direct setting link and searches localized labels", async () => {
  await i18n.changeLanguage("zh-CN");
  stubAiSettingsFetch();

  await renderAiSettings("/bots/test-id/ai?setting=timeouts");

  await expect.element(page.getByLabelText("Current query")).toHaveTextContent("setting=timeouts");
  await expect.element(page.getByLabelText("Current query")).toHaveTextContent("section=replies");
  await expect
    .element(page.getByRole("button", { name: /超时设置/ }))
    .toHaveAttribute("aria-expanded", "true");
  expect(document.activeElement?.id).not.toBe("ai-setting-timeouts-trigger");

  const search = page.getByRole("combobox", { name: "搜索设置…" });
  await search.fill("图片 OCR");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByLabelText("Current query")).toHaveTextContent("section=tools");
  await expect.element(page.getByLabelText("Current query")).toHaveTextContent("setting=image-ocr");
  await expect
    .element(page.getByRole("button", { name: /图片 OCR/ }))
    .toHaveAttribute("aria-expanded", "true");
});

test("scrolls a direct setting link after delayed config loading mounts the target", async () => {
  const resolveConfig = stubAiSettingsFetchWithDeferredConfig();
  const scrolledElements: Element[] = [];
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
    scrolledElements.push(this);
  });

  await renderAiSettings("/bots/test-id/ai?setting=image-ocr");

  expect(document.getElementById("ai-setting-image-ocr")).toBeNull();
  resolveConfig();

  await expect
    .element(page.getByRole("button", { name: /Image OCR/ }))
    .toHaveAttribute("aria-expanded", "true");
  const target = document.getElementById("ai-setting-image-ocr");
  expect(target).not.toBeNull();
  await vi.waitFor(() => {
    expect(scrolledElements).toContain(target);
  });
  expect(document.activeElement?.id).not.toBe("ai-setting-image-ocr-trigger");
});

test("opens GitHub tools after an OAuth callback", async () => {
  stubAiSettingsFetch();

  await renderAiSettings("/bots/test-id/ai?githubApp=connected");

  await expect
    .element(page.getByLabelText("Current query"))
    .toHaveTextContent("?section=tools&setting=github-tools");
  await expect
    .element(page.getByRole("button", { name: /GitHub identity and code access/ }))
    .toHaveAttribute("aria-expanded", "true");
});

test("keeps setting summaries visible on a mobile viewport", async () => {
  stubAiSettingsFetch();
  await page.viewport(390, 844);

  await renderAiSettings("/bots/test-id/ai?section=memory");

  await expect.element(page.getByRole("button", { name: /Conversation memory/ })).toBeVisible();
  const row = document.getElementById("ai-setting-conversation-memory");
  expect(row).not.toBeNull();
  await expect.element(page.elementLocator(row!).getByText("Disabled").first()).toBeVisible();
});

test("keeps save and category navigation reachable in a narrow desktop workspace", async () => {
  await page.viewport(768, 900);
  stubAiSettingsFetch();
  await renderAiSettings("/bots/test-id/ai?section=replies");
  await expect.element(page.getByTestId("ai-settings-sticky-header")).toBeVisible();
  const header = page.getByTestId("ai-settings-sticky-header").element() as HTMLElement;
  const workspace = header.parentElement!;
  // A desktop sidebar leaves only this much room even though the viewport is wider.
  workspace.style.width = "460px";
  const prompt = page.getByPlaceholder("You are a helpful assistant…");
  await prompt.fill("Keep this draft while switching categories");
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect.element(save).toBeEnabled();
  await expect
    .poll(() => {
      const button = save.element().getBoundingClientRect();
      const bounds = header.getBoundingClientRect();
      return button.left >= bounds.left && button.right <= bounds.right;
    })
    .toBe(true);
  const sections = page.getByRole("combobox", { name: "Settings section", exact: true });
  await expect.element(sections).toBeVisible();
  await sections.click();
  await page.getByRole("option", { name: "Memory", exact: true }).click();
  await sections.click();
  await page.getByRole("option", { name: "Reply Behavior", exact: true }).click();
  await expect.element(prompt).toHaveValue("Keep this draft while switching categories");
  await save.click();
  await expect.element(page.getByText("All changes saved", { exact: true })).toBeVisible();
});

test.each([1440, 390])("recovery configuration saves explicit fallback on %dpx", async (width) => {
  await page.viewport(width, width === 390 ? 844 : 900);
  const config: AiConfigPublic = {
    ...DEFAULT_CONFIG,
    providers: [
      {
        id: "provider-a",
        label: "Example Provider",
        baseURL: "https://example.invalid/v1",
        hasApiKey: true,
        providerFormat: "openai",
        defaultModel: "model-a",
        models: [{ id: "model-a" }, { id: "model-backup" }],
      },
    ],
  };
  const savedRecovery = {
    maxRetries: 2,
    fallback: { providerId: "provider-a", modelId: "model-backup" },
  };
  const fetchMock = stubAiSettingsFetch({
    config,
    selection: GLOBAL_SELECTION,
    saveResponse: () => {
      config.modelRecovery = savedRecovery;
      return Response.json({ ok: true, data: config, revision: "revision-2" });
    },
  });
  const { rendered } = await renderAiSettings("/bots/test-id/ai?section=providers");
  await page.getByRole("checkbox", { name: "Use a fallback model" }).click();
  await expect.element(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await page.getByRole("combobox", { name: "Fallback provider" }).click();
  await page.getByRole("option", { name: "Example Provider", exact: true }).click();
  await page.getByRole("combobox", { name: "Fallback model", exact: true }).click();
  await page.getByRole("option", { name: "model-backup", exact: true }).click();
  await page.getByRole("combobox", { name: "Extra retries per turn" }).click();
  await page.getByRole("option", { name: "Retries: 2", exact: true }).click();
  await page
    .getByRole("heading", { name: "Retries and fallback" })
    .element()
    .scrollIntoView({ block: "start" });
  await expect
    .element(page.getByLabelText("Fallback model", { exact: true }))
    .toHaveTextContent("model-backup");
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  if (import.meta.env.VITE_RECOVERY_SCREENSHOTS) {
    page
      .getByRole("heading", { name: "Retries and fallback" })
      .element()
      .parentElement!.parentElement!.scrollIntoView({ block: "center" });
    window.scrollBy(0, -100);
    await page
      .elementLocator(
        page.getByRole("heading", { name: "Retries and fallback" }).element().parentElement!
          .parentElement!,
      )
      .screenshot({ path: `/tmp/recovery-208-global-${width}.png` });
  }
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const saveCall = fetchMock.mock.calls.find(
    ([input, init]) => String(input).endsWith("/ai-config") && requestMethod(input, init) === "PUT",
  );
  expect(saveCall).toBeDefined();
  expect(JSON.parse(String(saveCall?.[1]?.body)).modelRecovery).toEqual(savedRecovery);
  await expect.element(page.getByText("All changes saved", { exact: true })).toBeVisible();
  await rendered.unmount();
  await renderAiSettings("/bots/test-id/ai?section=providers");
  await expect
    .element(page.getByRole("combobox", { name: "Fallback model", exact: true }))
    .toHaveTextContent("model-backup");
  await expect
    .element(page.getByRole("combobox", { name: "Extra retries per turn" }))
    .toHaveTextContent("Retries: 2");
});
