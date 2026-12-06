import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getAssistantStatus: vi.fn(),
  sendAssistantMessage: vi.fn(),
}));

vi.mock("@/services/analytics", () => mocks);

import { AssistantChat } from "@/components/AssistantChat";
import { I18nProvider } from "@/components/I18nProvider";
import { setLocale } from "@/lib/i18n/locales";

describe("AssistantChat", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setLocale("en");
  });

  it("sends a prompt and renders the ephemeral assistant reply", async () => {
    mocks.getAssistantStatus.mockResolvedValue({ available: true, service_tier: "free" });
    mocks.sendAssistantMessage.mockResolvedValue({ reply: "There are 20 donors." });

    render(
      <I18nProvider>
        <AssistantChat />
      </I18nProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Open registry assistant" }));
    expect(await screen.findByText(/Google may use submitted content to improve its products/))
      .toBeInTheDocument();
    fireEvent.change(await screen.findByLabelText("Ask the registry assistant"), {
      target: { value: "Summarize registry trends." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    expect(await screen.findByText("There are 20 donors.")).toBeInTheDocument();
    expect(mocks.sendAssistantMessage).toHaveBeenCalledWith("Summarize registry trends.");
    expect(mocks.getAssistantStatus).toHaveBeenCalledTimes(1);
  });

  it("does not offer chat when the backend assistant is not configured", async () => {
    mocks.getAssistantStatus.mockResolvedValue({ available: false, service_tier: null });

    render(
      <I18nProvider>
        <AssistantChat />
      </I18nProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Open registry assistant" }));

    expect(await screen.findByText("The assistant is not configured. Contact your administrator."))
      .toBeInTheDocument();
    expect(screen.queryByLabelText("Ask the registry assistant")).not.toBeInTheDocument();
    expect(mocks.sendAssistantMessage).not.toHaveBeenCalled();
  });
});
