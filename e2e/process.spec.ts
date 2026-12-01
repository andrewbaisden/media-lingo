import { expect, test, type Page } from "@playwright/test";

// Every HappyScribe and Voicebox route is mocked in the browser. These tests
// never reach HappyScribe and never create an order.

type VoiceStatus = {
  available: boolean;
  profiles: { id: string; name: string; engine?: string }[];
  message?: string;
};

const voiceboxOffline: VoiceStatus = {
  available: false,
  profiles: [],
  message:
    "Voicebox is not currently running. Start the local Voicebox service and try again.",
};

async function mockPipeline(
  page: Page,
  options: {
    transcriptionOrder?: Record<string, unknown>;
    voiceStatus?: VoiceStatus;
  } = {},
) {
  const calls: string[] = [];

  await page.route("**/api/happyscribe/upload-url", async (route) => {
    calls.push("upload-url");
    await route.fulfill({
      json: { signedUrl: "https://example.com/upload" },
    });
  });

  await page.route("https://example.com/**", async (route) => {
    await route.fulfill({ status: 200, body: "" });
  });

  await page.route("**/api/happyscribe/orders", async (route) => {
    calls.push("orders");
    await route.fulfill({ json: { id: "order-1", state: "submitted" } });
  });

  await page.route("**/api/happyscribe/translations", async (route) => {
    calls.push("translations");
    await route.fulfill({ json: { id: "order-2", state: "submitted" } });
  });

  await page.route("**/api/happyscribe/orders/order-1", async (route) => {
    await route.fulfill({
      json: options.transcriptionOrder ?? {
        id: "order-1",
        state: "fulfilled",
        status: "fulfilled",
        transcriptionId: "tx-original",
      },
    });
  });

  await page.route("**/api/happyscribe/orders/order-2", async (route) => {
    await route.fulfill({
      json: {
        id: "order-2",
        state: "fulfilled",
        status: "fulfilled",
        transcriptionId: "tx-translated",
      },
    });
  });

  await page.route("**/api/happyscribe/exports", async (route) => {
    const body = route.request().postDataJSON() as { transcriptionId: string };
    const text =
      body.transcriptionId === "tx-translated"
        ? "Hola y bienvenidos"
        : "Hello and welcome";
    await route.fulfill({ json: { text } });
  });

  await page.route("**/api/voicebox/status", async (route) => {
    await route.fulfill({ json: options.voiceStatus ?? voiceboxOffline });
  });

  return calls;
}

async function openStudio(page: Page) {
  await page.goto("/");
  await page.waitForFunction(
    () => sessionStorage.getItem("medialingo-ready") === "1",
  );
}

async function chooseFile(
  page: Page,
  name = "sample.mp3",
  mimeType = "audio/mpeg",
) {
  await page.locator("#media-file").setInputFiles({
    name,
    mimeType,
    buffer: Buffer.from("not-real-audio"),
  });
}

test("processes a file into both transcripts", async ({ page }) => {
  await mockPipeline(page);
  await openStudio(page);
  await chooseFile(page);
  await page.getByRole("button", { name: "Process" }).click();

  await expect(page.getByTestId("original-transcript")).toContainText(
    "Hello and welcome",
  );
  await expect(page.getByTestId("translated-transcript")).toContainText(
    "Hola y bienvenidos",
  );
  await expect(page.getByText("Upload complete")).toBeVisible();
  await expect(page.getByText("Translation complete").first()).toBeVisible();
  await expect(
    page.getByText("Voicebox is not currently running."),
  ).toBeVisible();
});

test("speaks the translation with a Voicebox profile", async ({ page }) => {
  await mockPipeline(page, {
    voiceStatus: {
      available: true,
      profiles: [{ id: "alloy", name: "Alloy", engine: "kokoro" }],
    },
  });
  let generateBody: Record<string, unknown> | undefined;
  await page.route("**/api/voicebox/generate", async (route) => {
    generateBody = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({ json: { audioUrl: "/api/voicebox/audio/gen-1" } });
  });
  await page.route("**/api/voicebox/audio/**", async (route) => {
    await route.fulfill({ status: 200, contentType: "audio/wav", body: "" });
  });

  await openStudio(page);
  await chooseFile(page);
  await page.getByRole("button", { name: "Process" }).click();
  await expect(page.getByTestId("translated-transcript")).toContainText(
    "Hola y bienvenidos",
  );

  await page.getByRole("button", { name: "Generate Voice" }).click();

  await expect(page.locator('audio[src^="/api/voicebox"]')).toHaveAttribute(
    "src",
    "/api/voicebox/audio/gen-1",
  );
  expect(generateBody).toMatchObject({
    text: "Hola y bienvenidos",
    profileId: "alloy",
    engine: "kokoro",
    language: "es",
  });
});

test("rejects an unsupported file before anything is uploaded", async ({
  page,
}) => {
  const calls = await mockPipeline(page);
  await openStudio(page);

  await expect(page.getByRole("button", { name: "Process" })).toBeDisabled();
  await chooseFile(page, "notes.txt", "text/plain");

  await expect(
    page.getByText(
      "This file type is not supported. Use MP3, WAV, M4A, MP4, MOV, or WebM.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Process" })).toBeDisabled();
  expect(calls).toEqual([]);
});

test("shows a HappyScribe failure and stops before translating", async ({
  page,
}) => {
  const calls = await mockPipeline(page, {
    transcriptionOrder: {
      id: "order-1",
      state: "failed",
      status: "failed",
      message: "HappyScribe could not transcribe this file.",
    },
  });
  await openStudio(page);
  await chooseFile(page);
  await page.getByRole("button", { name: "Process" }).click();

  await expect(
    page.getByText("HappyScribe could not transcribe this file."),
  ).toBeVisible();
  expect(calls).toEqual(["upload-url", "orders"]);
  await expect(page.getByTestId("translated-transcript")).toHaveCount(0);
});
