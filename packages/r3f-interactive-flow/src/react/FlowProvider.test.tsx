import React, { act, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FlowControls, FlowDirection } from "../core/types";
import { FlowMachineContext } from "./FlowContext";
import type { FlowProviderProps } from "./FlowProvider";
import { FlowProvider } from "./FlowProvider";
import { useFlow } from "./useFlow";
import { useFlowProgress } from "./useFlowProgress";

class MinimalNode {
  childNodes: MinimalNode[] = [];
  nodeType = 0;
  nodeName = "";
  ownerDocument: MinimalDocument | null = null;
  parentNode: MinimalNode | null = null;

  appendChild(node: MinimalNode): MinimalNode {
    this.childNodes.push(node);
    node.parentNode = this;

    return node;
  }

  append(...nodes: MinimalNode[]): void {
    for (const node of nodes) {
      this.appendChild(node);
    }
  }

  remove(): void {
    this.parentNode?.removeChild(this);
  }

  insertBefore(node: MinimalNode, beforeNode: MinimalNode | null): MinimalNode {
    const index = beforeNode === null ? -1 : this.childNodes.indexOf(beforeNode);

    if (index === -1) {
      return this.appendChild(node);
    }

    this.childNodes.splice(index, 0, node);
    node.parentNode = this;

    return node;
  }

  removeChild(node: MinimalNode): MinimalNode {
    this.childNodes = this.childNodes.filter((child) => child !== node);
    node.parentNode = null;

    return node;
  }

  addEventListener(): void {}

  removeEventListener(): void {}

  get textContent(): string {
    return this.childNodes.map((child) => child.textContent).join("");
  }

  set textContent(value: string) {
    const text = this.ownerDocument?.createTextNode(value) ?? new MinimalText(value);
    this.childNodes = [text];
    text.parentNode = this;
  }
}

class MinimalText extends MinimalNode {
  data: string;

  constructor(data: string) {
    super();
    this.data = data;
    this.nodeType = 3;
    this.nodeName = "#text";
  }

  override get textContent(): string {
    return this.data;
  }

  override set textContent(value: string) {
    this.data = value;
  }
}

class MinimalElement extends MinimalNode {
  attributes: Record<string, string> = {};
  namespaceURI = "http://www.w3.org/1999/xhtml";
  style: Record<string, string> = {};
  tagName: string;

  constructor(tagName: string) {
    super();
    this.nodeType = 1;
    this.nodeName = tagName.toUpperCase();
    this.tagName = this.nodeName;
  }

  setAttribute(name: string, value: string): void {
    this.attributes[name] = value;
  }

  removeAttribute(name: string): void {
    delete this.attributes[name];
  }
}

class MinimalDocument extends MinimalNode {
  body: MinimalElement;
  defaultView = globalThis;
  documentElement: MinimalElement;

  constructor() {
    super();
    this.nodeType = 9;
    this.nodeName = "#document";
    this.ownerDocument = this;
    this.documentElement = this.createElement("html");
    this.body = this.createElement("body");
  }

  createElement(tagName: string): MinimalElement {
    const element = new MinimalElement(tagName);
    element.ownerDocument = this;

    return element;
  }

  createElementNS(namespaceURI: string, tagName: string): MinimalElement {
    const element = this.createElement(tagName);
    element.namespaceURI = namespaceURI;

    return element;
  }

  createTextNode(data: string): MinimalText {
    const text = new MinimalText(data);
    text.ownerDocument = this;

    return text;
  }
}

function installMinimalDom(): void {
  const document = new MinimalDocument();

  Object.assign(globalThis, {
    document,
    window: globalThis,
    Document: MinimalDocument,
    Element: MinimalElement,
    HTMLElement: MinimalElement,
    HTMLIFrameElement: class MinimalHTMLIFrameElement extends MinimalElement {},
    Node: MinimalNode,
    SVGElement: MinimalElement
  });
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { userAgent: "node" }
  });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
}

installMinimalDom();

const { createRoot } = await import("react-dom/client");

type TestPhase = "intro" | "work" | "contact";

const phases = ["intro", "work", "contact"] as const;

let container: HTMLDivElement;
let root: Root | undefined;

type RenderedSnapshot = Pick<
  FlowControls<TestPhase>,
  "phase" | "phaseIndex" | "progress" | "direction" | "isTransitioning" | "isLocked"
>;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });

  container.remove();
  vi.restoreAllMocks();
});

function ControlsProbe({ onRender }: { onRender: (controls: FlowControls<TestPhase>) => void }) {
  const controls = useFlow<TestPhase>();

  onRender(controls);

  return (
    <output data-testid="snapshot">
      {JSON.stringify({
        phase: controls.phase,
        phaseIndex: controls.phaseIndex,
        progress: controls.progress,
        direction: controls.direction,
        isTransitioning: controls.isTransitioning,
        isLocked: controls.isLocked
      })}
    </output>
  );
}

function ProgressProbe({ onRender }: { onRender: (progress: number) => void }) {
  const progress = useFlowProgress();

  onRender(progress);

  return <output data-testid="progress">{progress}</output>;
}

function ConsistencyProbe({
  onRender
}: {
  onRender: (snapshot: RenderedSnapshot & { progressHook: number }) => void;
}) {
  const controls = useFlow<TestPhase>();
  const progress = useFlowProgress();
  const snapshot = {
    phase: controls.phase,
    phaseIndex: controls.phaseIndex,
    progress: controls.progress,
    progressHook: progress,
    direction: controls.direction,
    isTransitioning: controls.isTransitioning,
    isLocked: controls.isLocked
  };

  onRender(snapshot);

  return <output data-testid="consistency">{JSON.stringify(snapshot)}</output>;
}

function MachineProbe({
  onRender
}: {
  onRender: (value: NonNullable<React.ContextType<typeof FlowMachineContext>>) => void;
}) {
  const value = useContext(FlowMachineContext);

  if (value === null) {
    throw new Error("missing FlowContext");
  }

  onRender(value);

  return null;
}

function renderFlow(
  children: ReactNode,
  initialPhase?: TestPhase,
  props?: Partial<Omit<FlowProviderProps<TestPhase>, "children" | "phases" | "initialPhase">>
) {
  act(() => {
    const providerProps = {
      phases,
      ...(initialPhase !== undefined ? { initialPhase } : {}),
      ...props
    };

    root?.render(<FlowProvider {...providerProps}>{children}</FlowProvider>);
  });
}

function renderInlineFlow({
  children,
  initialPhase,
  providerKey,
  transitionDurationMs,
  cooldownMs,
  easing,
  transition
}: Omit<FlowProviderProps<TestPhase>, "phases"> & { providerKey?: string }): void {
  act(() => {
    root?.render(
      <FlowProvider
        key={providerKey}
        phases={["intro", "work", "contact"]}
        {...(initialPhase !== undefined ? { initialPhase } : {})}
        {...(transitionDurationMs !== undefined ? { transitionDurationMs } : {})}
        {...(cooldownMs !== undefined ? { cooldownMs } : {})}
        {...(easing !== undefined ? { easing } : {})}
        {...(transition !== undefined ? { transition } : {})}
      >
        {children}
      </FlowProvider>
    );
  });
}

function getRenderedSnapshot(): RenderedSnapshot {
  return JSON.parse(container.textContent) as RenderedSnapshot;
}

class ErrorBoundary extends React.Component<{ children: ReactNode }, { message: string | null }> {
  state = { message: null };

  static getDerivedStateFromError(error: Error) {
    return { message: error.message };
  }

  render() {
    if (this.state.message !== null) {
      return <output data-testid="error">{this.state.message}</output>;
    }

    return this.props.children;
  }
}

describe("FlowProvider and hooks", () => {
  it("provides the initial phase snapshot from phases", () => {
    let latestControls: FlowControls<TestPhase> | undefined;

    renderFlow(<ControlsProbe onRender={(controls) => (latestControls = controls)} />);

    expect(latestControls).toMatchObject({
      phase: "intro",
      phaseIndex: 0,
      progress: 0,
      direction: "none",
      isTransitioning: false,
      isCoolingDown: false,
      isLocked: false
    });
    expect(container.textContent).toContain('"phase":"intro"');
  });

  it("resolves the initial snapshot from the configured initial phase", () => {
    let latestControls: FlowControls<TestPhase> | undefined;

    renderFlow(<ControlsProbe onRender={(controls) => (latestControls = controls)} />, "work");

    expect(latestControls).toMatchObject({
      phase: "work",
      phaseIndex: 1,
      progress: 0,
      direction: "none",
      isTransitioning: false,
      isLocked: false
    });
    expect(container.textContent).toContain('"phase":"work"');
  });

  it("returns the expected controls shape from useFlow", () => {
    let latestControls: FlowControls<TestPhase> | undefined;

    renderFlow(<ControlsProbe onRender={(controls) => (latestControls = controls)} />);

    expect(Object.keys(latestControls ?? {}).sort()).toEqual([
      "direction",
      "goTo",
      "isCoolingDown",
      "isLocked",
      "isTransitioning",
      "lock",
      "next",
      "phase",
      "phaseIndex",
      "prev",
      "progress",
      "unlock"
    ]);
    expect(latestControls?.next).toEqual(expect.any(Function));
    expect(latestControls?.prev).toEqual(expect.any(Function));
    expect(latestControls?.goTo).toEqual(expect.any(Function));
    expect(latestControls?.lock).toEqual(expect.any(Function));
    expect(latestControls?.unlock).toEqual(expect.any(Function));
  });

  it("updates React snapshot state when next is called", () => {
    let latestControls: FlowControls<TestPhase> | undefined;

    renderFlow(<ControlsProbe onRender={(controls) => (latestControls = controls)} />);

    let accepted: boolean | undefined;

    act(() => {
      accepted = latestControls?.next();
    });

    expect(accepted).toBe(true);
    expect(latestControls).toMatchObject({
      phase: "work",
      phaseIndex: 1,
      progress: 0,
      direction: "next",
      isTransitioning: true,
      isLocked: false
    });
    expect(container.textContent).toContain('"phase":"work"');
  });

  it("updates React snapshot state when goTo is called", () => {
    let latestControls: FlowControls<TestPhase> | undefined;

    renderFlow(<ControlsProbe onRender={(controls) => (latestControls = controls)} />);

    let accepted: boolean | undefined;

    act(() => {
      accepted = latestControls?.goTo("contact");
    });

    expect(accepted).toBe(true);
    expect(latestControls).toMatchObject({
      phase: "contact",
      phaseIndex: 2,
      progress: 0,
      direction: "next",
      isTransitioning: true,
      isLocked: false
    });
    expect(container.textContent).toContain('"phase":"contact"');
  });

  it("continues to throw for an unknown goTo target through the public controls", () => {
    let latestControls: FlowControls<TestPhase> | undefined;

    renderFlow(<ControlsProbe onRender={(controls) => (latestControls = controls)} />);

    expect(() => {
      act(() => {
        latestControls?.goTo("missing" as TestPhase);
      });
    }).toThrow(/Unknown phase/);

    expect(latestControls).toMatchObject({
      phase: "intro",
      phaseIndex: 0,
      progress: 0,
      direction: "none",
      isTransitioning: false,
      isLocked: false
    });
  });

  it("updates isLocked when lock and unlock are called", () => {
    let latestControls: FlowControls<TestPhase> | undefined;

    renderFlow(<ControlsProbe onRender={(controls) => (latestControls = controls)} />);

    act(() => {
      latestControls?.lock();
    });

    expect(latestControls?.isLocked).toBe(true);
    expect(container.textContent).toContain('"isLocked":true');

    act(() => {
      latestControls?.unlock();
    });

    expect(latestControls?.isLocked).toBe(false);
    expect(container.textContent).toContain('"isLocked":false');
  });

  it("does not navigate while locked and resumes navigation after unlock", () => {
    let latestControls: FlowControls<TestPhase> | undefined;

    renderFlow(<ControlsProbe onRender={(controls) => (latestControls = controls)} />);

    let lockedNextAccepted: boolean | undefined;
    let lockedGoToAccepted: boolean | undefined;

    act(() => {
      latestControls?.lock();
      lockedNextAccepted = latestControls?.next();
      lockedGoToAccepted = latestControls?.goTo("contact");
    });

    expect(lockedNextAccepted).toBe(false);
    expect(lockedGoToAccepted).toBe(false);
    expect(latestControls).toMatchObject({
      phase: "intro",
      phaseIndex: 0,
      progress: 0,
      direction: "none",
      isTransitioning: false,
      isLocked: true
    });
    expect(getRenderedSnapshot()).toEqual({
      phase: "intro",
      phaseIndex: 0,
      progress: 0,
      direction: "none",
      isTransitioning: false,
      isLocked: true
    });

    let unlockedNextAccepted: boolean | undefined;

    act(() => {
      latestControls?.unlock();
      unlockedNextAccepted = latestControls?.next();
    });

    expect(unlockedNextAccepted).toBe(true);
    expect(latestControls).toMatchObject({
      phase: "work",
      phaseIndex: 1,
      progress: 0,
      direction: "next",
      isTransitioning: true,
      isLocked: false
    });
  });

  it("returns the current provider progress from useFlowProgress", () => {
    let latestControls: FlowControls<TestPhase> | undefined;
    let latestProgress: number | undefined;

    renderFlow(
      <>
        <ControlsProbe onRender={(controls) => (latestControls = controls)} />
        <ProgressProbe onRender={(progress) => (latestProgress = progress)} />
      </>
    );

    expect(latestProgress).toBe(0);
    expect(latestProgress).toBe(latestControls?.progress);

    act(() => {
      latestControls?.next();
    });

    expect(latestProgress).toBe(0);
    expect(latestProgress).toBe(latestControls?.progress);
  });

  it("keeps useFlowProgress aligned with useFlow progress during transitions", () => {
    let context: NonNullable<React.ContextType<typeof FlowMachineContext>> | undefined;
    let latestControls: FlowControls<TestPhase> | undefined;
    let latestProgress: number | undefined;

    renderFlow(
      <>
        <ControlsProbe onRender={(controls) => (latestControls = controls)} />
        <ProgressProbe onRender={(progress) => (latestProgress = progress)} />
        <MachineProbe onRender={(value) => (context = value)} />
      </>,
      undefined,
      { transition: { duration: 100 } }
    );

    act(() => {
      latestControls?.next();
      context?.machine.update(40);
      context?.syncSnapshot();
    });

    expect(latestControls).toMatchObject({
      phase: "work",
      progress: 0.4,
      isTransitioning: true
    });
    expect(latestProgress).toBe(latestControls?.progress);
  });

  it("returns completed transition progress from useFlowProgress", () => {
    let context: NonNullable<React.ContextType<typeof FlowMachineContext>> | undefined;
    let latestControls: FlowControls<TestPhase> | undefined;
    let latestProgress: number | undefined;

    renderFlow(
      <>
        <ControlsProbe onRender={(controls) => (latestControls = controls)} />
        <ProgressProbe onRender={(progress) => (latestProgress = progress)} />
        <MachineProbe onRender={(value) => (context = value)} />
      </>,
      undefined,
      { transition: { duration: 100 } }
    );

    act(() => {
      latestControls?.next();
      context?.machine.update(100);
      context?.syncSnapshot();
    });

    expect(latestControls).toMatchObject({
      phase: "work",
      progress: 1,
      isTransitioning: false
    });
    expect(latestProgress).toBe(1);
    expect(latestProgress).toBe(latestControls?.progress);
  });

  it("keeps hook snapshots stable after current-phase and boundary no-op navigation", () => {
    let latestControls: FlowControls<TestPhase> | undefined;
    let latestSnapshot: (RenderedSnapshot & { progressHook: number }) | undefined;

    renderFlow(
      <>
        <ControlsProbe onRender={(controls) => (latestControls = controls)} />
        <ConsistencyProbe onRender={(snapshot) => (latestSnapshot = snapshot)} />
      </>
    );

    const initialSnapshot = latestSnapshot;

    act(() => {
      latestControls?.goTo("intro");
      latestControls?.prev();
    });

    expect(latestSnapshot).toEqual(initialSnapshot);
    expect(latestSnapshot?.progressHook).toBe(latestSnapshot?.progress);
    expect(latestSnapshot).toMatchObject({
      phase: "intro",
      phaseIndex: 0,
      progress: 0,
      progressHook: 0,
      direction: "none",
      isTransitioning: false,
      isLocked: false
    });
  });

  it("keeps hook progress consistent through manual lock and unlock", () => {
    let latestControls: FlowControls<TestPhase> | undefined;
    let latestSnapshot: (RenderedSnapshot & { progressHook: number }) | undefined;

    renderFlow(
      <>
        <ControlsProbe onRender={(controls) => (latestControls = controls)} />
        <ConsistencyProbe onRender={(snapshot) => (latestSnapshot = snapshot)} />
      </>
    );

    act(() => {
      latestControls?.lock();
    });

    expect(latestSnapshot).toMatchObject({
      phase: "intro",
      phaseIndex: 0,
      progress: 0,
      progressHook: 0,
      direction: "none",
      isTransitioning: false,
      isLocked: true
    });
    expect(latestSnapshot?.progressHook).toBe(latestSnapshot?.progress);

    act(() => {
      latestControls?.unlock();
    });

    expect(latestSnapshot).toMatchObject({
      phase: "intro",
      phaseIndex: 0,
      progress: 0,
      progressHook: 0,
      direction: "none",
      isTransitioning: false,
      isLocked: false
    });
    expect(latestSnapshot?.progressHook).toBe(latestSnapshot?.progress);
  });

  it("does not change useFlowProgress for same-phase or boundary no-op navigation", () => {
    let latestControls: FlowControls<TestPhase> | undefined;
    let latestProgress: number | undefined;

    renderFlow(
      <>
        <ControlsProbe onRender={(controls) => (latestControls = controls)} />
        <ProgressProbe onRender={(progress) => (latestProgress = progress)} />
      </>
    );

    expect(latestProgress).toBe(0);

    act(() => {
      latestControls?.goTo("intro");
      latestControls?.prev();
    });

    expect(latestControls).toMatchObject({
      phase: "intro",
      progress: 0,
      isTransitioning: false
    });
    expect(latestProgress).toBe(0);
    expect(latestProgress).toBe(latestControls?.progress);
  });

  it("keeps the React snapshot stable when prev is called at the first phase", () => {
    let latestControls: FlowControls<TestPhase> | undefined;

    renderFlow(<ControlsProbe onRender={(controls) => (latestControls = controls)} />);

    const initialSnapshot = getRenderedSnapshot();

    let prevAccepted: boolean | undefined;

    act(() => {
      prevAccepted = latestControls?.prev();
    });

    expect(prevAccepted).toBe(false);
    expect(getRenderedSnapshot()).toEqual(initialSnapshot);
    expect(latestControls).toMatchObject(initialSnapshot);

    let nextAccepted: boolean | undefined;

    act(() => {
      nextAccepted = latestControls?.next();
    });

    expect(nextAccepted).toBe(true);
    expect(getRenderedSnapshot()).toEqual({
      phase: "work",
      phaseIndex: 1,
      progress: 0,
      direction: "next",
      isTransitioning: true,
      isLocked: false
    });
  });

  it("keeps the React snapshot stable when next is called at the last phase", () => {
    let context: NonNullable<React.ContextType<typeof FlowMachineContext>> | undefined;
    let latestControls: FlowControls<TestPhase> | undefined;

    renderFlow(
      <>
        <ControlsProbe onRender={(controls) => (latestControls = controls)} />
        <MachineProbe onRender={(value) => (context = value)} />
      </>,
      undefined,
      { transition: { duration: 100 } }
    );

    act(() => {
      latestControls?.goTo("contact");
      context?.machine.update(100);
      context?.syncSnapshot();
    });

    const completedSnapshot = getRenderedSnapshot();

    let nextAccepted: boolean | undefined;

    act(() => {
      nextAccepted = latestControls?.next();
    });

    expect(nextAccepted).toBe(false);
    expect(getRenderedSnapshot()).toEqual(completedSnapshot);
    expect(latestControls).toMatchObject(completedSnapshot);

    let prevAccepted: boolean | undefined;

    act(() => {
      prevAccepted = latestControls?.prev();
    });

    expect(prevAccepted).toBe(true);
    expect(getRenderedSnapshot()).toEqual({
      phase: "work",
      phaseIndex: 1,
      progress: 0,
      direction: "prev",
      isTransitioning: true,
      isLocked: false
    });
  });

  it("keeps the completed React snapshot stable when goTo targets the current phase", () => {
    let context: NonNullable<React.ContextType<typeof FlowMachineContext>> | undefined;
    let latestControls: FlowControls<TestPhase> | undefined;

    renderFlow(
      <>
        <ControlsProbe onRender={(controls) => (latestControls = controls)} />
        <MachineProbe onRender={(value) => (context = value)} />
      </>,
      undefined,
      { transition: { duration: 100 } }
    );

    act(() => {
      latestControls?.next();
      context?.machine.update(100);
      context?.syncSnapshot();
    });

    const completedSnapshot = getRenderedSnapshot();

    let goToAccepted: boolean | undefined;

    act(() => {
      goToAccepted = latestControls?.goTo("work");
    });

    expect(goToAccepted).toBe(false);
    expect(getRenderedSnapshot()).toEqual(completedSnapshot);
    expect(latestControls).toMatchObject(completedSnapshot);
  });

  it("accepts transition options and passes them to the core machine", () => {
    let context: NonNullable<React.ContextType<typeof FlowMachineContext>> | undefined;
    let latestControls: FlowControls<TestPhase> | undefined;

    renderFlow(
      <>
        <ControlsProbe onRender={(controls) => (latestControls = controls)} />
        <MachineProbe onRender={(value) => (context = value)} />
      </>,
      undefined,
      {
        transition: {
          duration: 200,
          easing: (progress) => progress * progress
        }
      }
    );

    act(() => {
      latestControls?.next();
    });

    act(() => {
      context?.machine.update(100);
      context?.syncSnapshot();
    });

    expect(latestControls).toMatchObject({
      phase: "work",
      progress: 0.25,
      isTransitioning: true
    });
  });

  it("passes transition cooldown through the provider", () => {
    let context: NonNullable<React.ContextType<typeof FlowMachineContext>> | undefined;
    let latestControls: FlowControls<TestPhase> | undefined;

    renderFlow(
      <>
        <ControlsProbe onRender={(controls) => (latestControls = controls)} />
        <MachineProbe onRender={(value) => (context = value)} />
      </>,
      undefined,
      {
        transition: {
          duration: 100,
          cooldown: 300
        }
      }
    );

    act(() => {
      latestControls?.next();
      context?.machine.update(100);
      context?.syncSnapshot();
    });

    expect(latestControls).toMatchObject({
      phase: "work",
      isTransitioning: false
    });

    act(() => {
      latestControls?.next();
    });

    expect(latestControls).toMatchObject({
      phase: "work",
      isTransitioning: false
    });

    act(() => {
      context?.machine.update(299);
      context?.syncSnapshot();
      latestControls?.next();
    });

    expect(latestControls).toMatchObject({
      phase: "work",
      isTransitioning: false
    });

    act(() => {
      context?.machine.update(1);
      context?.syncSnapshot();
      latestControls?.next();
    });

    expect(latestControls).toMatchObject({
      phase: "contact",
      isTransitioning: true
    });
  });

  it("uses transition byPhase options from the source phase through the provider", () => {
    let context: NonNullable<React.ContextType<typeof FlowMachineContext>> | undefined;
    let latestControls: FlowControls<TestPhase> | undefined;

    renderFlow(
      <>
        <ControlsProbe onRender={(controls) => (latestControls = controls)} />
        <MachineProbe onRender={(value) => (context = value)} />
      </>,
      "work",
      {
        transition: {
          duration: 1000,
          byPhase: {
            intro: { duration: 100, easing: () => 0 },
            work: { duration: 200, easing: (progress) => progress * progress },
            contact: { duration: 800, easing: () => 1 }
          }
        }
      }
    );

    act(() => {
      latestControls?.prev();
      context?.machine.update(100);
      context?.syncSnapshot();
    });

    expect(latestControls).toMatchObject({
      phase: "intro",
      progress: 0.25,
      direction: "prev",
      isTransitioning: true
    });
  });

  it("keeps legacy timing props working through the provider", () => {
    let context: NonNullable<React.ContextType<typeof FlowMachineContext>> | undefined;

    renderFlow(<MachineProbe onRender={(value) => (context = value)} />, undefined, {
      transitionDurationMs: 200,
      easing: (progress) => progress * progress
    });

    act(() => {
      context?.machine.next();
      context?.machine.update(100);
      context?.syncSnapshot();
    });

    expect(context?.machine.progress).toBe(0.25);
  });

  it("lets transition props take precedence over legacy timing props through the provider", () => {
    let context: NonNullable<React.ContextType<typeof FlowMachineContext>> | undefined;
    let latestControls: FlowControls<TestPhase> | undefined;

    renderFlow(
      <>
        <ControlsProbe onRender={(controls) => (latestControls = controls)} />
        <MachineProbe onRender={(value) => (context = value)} />
      </>,
      undefined,
      {
        transitionDurationMs: 1000,
        cooldownMs: 1000,
        easing: () => 0,
        transition: {
          duration: 200,
          cooldown: 300,
          easing: (progress) => progress
        }
      }
    );

    act(() => {
      latestControls?.next();
      context?.machine.update(100);
      context?.syncSnapshot();
    });

    expect(latestControls).toMatchObject({
      phase: "work",
      progress: 0.5,
      isTransitioning: true
    });

    act(() => {
      context?.machine.update(100);
      context?.syncSnapshot();
      latestControls?.next();
    });

    expect(latestControls).toMatchObject({
      phase: "work",
      isTransitioning: false
    });

    act(() => {
      context?.machine.update(299);
      context?.syncSnapshot();
      latestControls?.next();
    });

    expect(latestControls).toMatchObject({
      phase: "work",
      isTransitioning: false
    });

    act(() => {
      context?.machine.update(1);
      context?.syncSnapshot();
      latestControls?.next();
    });

    expect(latestControls).toMatchObject({
      phase: "contact",
      isTransitioning: true
    });
  });

  it("renders children without a Canvas wrapper", () => {
    renderFlow(<output data-testid="child">plain child</output>);

    expect(container.textContent).toBe("plain child");
  });

  it("does not require browser globals at module import time", async () => {
    const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
    const documentDescriptor = Object.getOwnPropertyDescriptor(globalThis, "document");

    vi.resetModules();

    try {
      Reflect.deleteProperty(globalThis, "window");
      Reflect.deleteProperty(globalThis, "document");

      await expect(import("./FlowProvider")).resolves.toHaveProperty("FlowProvider");
    } finally {
      if (windowDescriptor !== undefined) {
        Object.defineProperty(globalThis, "window", windowDescriptor);
      }

      if (documentDescriptor !== undefined) {
        Object.defineProperty(globalThis, "document", documentDescriptor);
      }

      vi.resetModules();
    }
  });

  it("keeps isSettling out of the public FlowControls type", () => {
    let latestControls: FlowControls<TestPhase> | undefined;

    renderFlow(<ControlsProbe onRender={(controls) => (latestControls = controls)} />);

    expect(latestControls).not.toHaveProperty("isSettling");

    // @ts-expect-error isSettling is internal machine state, not part of the public FlowControls type.
    const isSettlingOnControls = latestControls?.isSettling;
    void isSettlingOnControls;
  });

  it("throws a clear error when useFlow is rendered outside FlowProvider", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    act(() => {
      root?.render(
        <ErrorBoundary>
          <ControlsProbe onRender={() => undefined} />
        </ErrorBoundary>
      );
    });

    expect(container.textContent).toBe("useFlow must be used inside FlowProvider.");
  });

  it("throws a clear error when useFlowProgress is rendered outside FlowProvider", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    act(() => {
      root?.render(
        <ErrorBoundary>
          <ProgressProbe onRender={() => undefined} />
        </ErrorBoundary>
      );
    });

    expect(container.textContent).toBe("useFlowProgress must be used inside FlowProvider.");
  });
});

// Deterministic requestAnimationFrame clock used only for the provider-owned
// clock tests below. It is installed per test and removed afterwards so the
// suites above keep running with no requestAnimationFrame available.
const frameCallbacks = new Map<number, FrameRequestCallback>();
let nextFrameId = 1;
let frameNow = 0;

function installFrameClock(): void {
  frameCallbacks.clear();
  nextFrameId = 1;
  frameNow = 0;
  globalThis.requestAnimationFrame = (callback: FrameRequestCallback): number => {
    const id = nextFrameId++;
    frameCallbacks.set(id, callback);

    return id;
  };
  globalThis.cancelAnimationFrame = (id: number): void => {
    frameCallbacks.delete(id);
  };
}

function uninstallFrameClock(): void {
  frameCallbacks.clear();
  Reflect.deleteProperty(globalThis, "requestAnimationFrame");
  Reflect.deleteProperty(globalThis, "cancelAnimationFrame");
}

function pendingFrameCount(): number {
  return frameCallbacks.size;
}

// Advance the provider clock by one frame. The first frame after a clock start
// only establishes the time baseline (delta 0); later frames apply deltaMs.
function runFrameAt(now: number): void {
  frameNow = now;
  const pending = [...frameCallbacks.values()];
  frameCallbacks.clear();

  act(() => {
    for (const callback of pending) {
      callback(now);
    }
  });
}

function advanceClock(deltaMs: number): void {
  runFrameAt(frameNow + deltaMs);
}

describe("FlowProvider provider-owned transition clock", () => {
  beforeEach(() => {
    installFrameClock();
  });

  afterEach(() => {
    uninstallFrameClock();
  });

  it("treats the first RAF timestamp as a zero-delta baseline", () => {
    let latestControls: FlowControls<TestPhase> | undefined;

    renderFlow(<ControlsProbe onRender={(controls) => (latestControls = controls)} />, undefined, {
      transition: { duration: 100 }
    });

    let accepted: boolean | undefined;

    act(() => {
      accepted = latestControls?.next();
    });

    // Accepted positive-duration navigation still starts the provider-owned clock.
    expect(accepted).toBe(true);
    expect(pendingFrameCount()).toBe(1);

    // Provider transition and cooldown time comes from RAF timestamp differences; the first timestamp is only the baseline.
    runFrameAt(1000);

    expect(latestControls).toMatchObject({
      phase: "work",
      progress: 0,
      direction: "next",
      isTransitioning: true
    });
    expect(pendingFrameCount()).toBe(1);

    runFrameAt(1050);

    expect(latestControls).toMatchObject({
      phase: "work",
      progress: 0.5,
      direction: "next",
      isTransitioning: true
    });
  });

  it("settles transition and cooldown from one later large RAF delta", () => {
    let latestControls: FlowControls<TestPhase> | undefined;

    renderFlow(<ControlsProbe onRender={(controls) => (latestControls = controls)} />, undefined, {
      transition: { duration: 100, cooldown: 300 }
    });

    act(() => {
      latestControls?.next();
    });

    expect(pendingFrameCount()).toBe(1);

    runFrameAt(1000);
    expect(pendingFrameCount()).toBe(1);

    // The single 400ms RAF delta spends 100ms on transition, then 300ms on cooldown.
    runFrameAt(1400);

    expect(latestControls).toMatchObject({
      phase: "work",
      progress: 1,
      direction: "none",
      isTransitioning: false
    });
    expect(pendingFrameCount()).toBe(0);

    act(() => {
      latestControls?.next();
    });

    expect(latestControls).toMatchObject({
      phase: "contact",
      progress: 0,
      direction: "next",
      isTransitioning: true
    });
    expect(pendingFrameCount()).toBe(1);
  });

  it("treats a decreasing RAF timestamp difference as zero delta", () => {
    let latestControls: FlowControls<TestPhase> | undefined;

    renderFlow(<ControlsProbe onRender={(controls) => (latestControls = controls)} />, undefined, {
      transition: { duration: 100 }
    });

    act(() => {
      latestControls?.next();
    });

    runFrameAt(1000);
    runFrameAt(900);

    expect(latestControls).toMatchObject({
      phase: "work",
      progress: 0,
      direction: "next",
      isTransitioning: true
    });
    expect(pendingFrameCount()).toBe(1);
  });

  it("keeps zero-duration transitions settled while provider cooldown remains clocked", () => {
    let latestControls: FlowControls<TestPhase> | undefined;

    renderFlow(<ControlsProbe onRender={(controls) => (latestControls = controls)} />, undefined, {
      transition: { duration: 0, cooldown: 300 }
    });

    let firstAccepted: boolean | undefined;

    act(() => {
      firstAccepted = latestControls?.next();
    });

    // An accepted zero-duration navigation still returns true through the public controls.
    expect(firstAccepted).toBe(true);
    expect(latestControls).toMatchObject({
      phase: "work",
      progress: 1,
      direction: "none",
      isTransitioning: false,
      isCoolingDown: true
    });
    expect(pendingFrameCount()).toBe(1);

    runFrameAt(1000);
    runFrameAt(1299);

    let cooldownAccepted: boolean | undefined;

    act(() => {
      cooldownAccepted = latestControls?.next();
    });

    // Provider cooldown behavior is unchanged: navigation stays rejected until it elapses.
    expect(cooldownAccepted).toBe(false);
    expect(latestControls).toMatchObject({ phase: "work", isTransitioning: false });
    expect(pendingFrameCount()).toBe(1);

    runFrameAt(1300);

    expect(latestControls?.isCoolingDown).toBe(false);
    expect(pendingFrameCount()).toBe(0);

    let afterCooldownAccepted: boolean | undefined;

    act(() => {
      afterCooldownAccepted = latestControls?.next();
    });

    expect(afterCooldownAccepted).toBe(true);
    expect(latestControls).toMatchObject({
      phase: "contact",
      progress: 1,
      direction: "none",
      isTransitioning: false
    });
  });

  it("synchronizes cooldown boundaries without cooldown-only frame renders", () => {
    let latestControls: FlowControls<TestPhase> | undefined;
    let renderCount = 0;

    renderFlow(
      <ControlsProbe
        onRender={(controls) => {
          latestControls = controls;
          renderCount += 1;
        }}
      />,
      undefined,
      { transition: { duration: 100, cooldown: 300 } }
    );

    act(() => {
      latestControls?.next();
    });
    expect(latestControls?.isCoolingDown).toBe(false);

    advanceClock(16);
    advanceClock(100);
    expect(latestControls).toMatchObject({
      isTransitioning: false,
      isCoolingDown: true
    });
    const completionRenderCount = renderCount;

    advanceClock(150);
    advanceClock(149);
    expect(latestControls?.isCoolingDown).toBe(true);
    expect(renderCount).toBe(completionRenderCount);

    advanceClock(1);
    expect(latestControls?.isCoolingDown).toBe(false);
    expect(renderCount).toBe(completionRenderCount + 1);
  });

  it("advances React progress continuously through a Canvas-free navigation", () => {
    let latestControls: FlowControls<TestPhase> | undefined;
    let latestProgress: number | undefined;

    renderFlow(
      <>
        <ControlsProbe onRender={(controls) => (latestControls = controls)} />
        <ProgressProbe onRender={(progress) => (latestProgress = progress)} />
      </>,
      undefined,
      { transition: { duration: 1000 } }
    );

    // Transition start: React progress is 0 and the machine is transitioning.
    act(() => {
      latestControls?.next();
    });

    expect(latestControls).toMatchObject({
      phase: "work",
      progress: 0,
      isTransitioning: true
    });
    expect(latestProgress).toBe(0);

    // Intermediate frame: React progress moves strictly between 0 and 1.
    advanceClock(16); // baseline frame establishes the time origin (delta 0)
    advanceClock(250);

    expect(latestControls?.isTransitioning).toBe(true);
    expect(latestControls?.progress).toBeGreaterThan(0);
    expect(latestControls?.progress).toBeLessThan(1);
    expect(latestProgress).toBe(latestControls?.progress);

    // Completion frame: React progress reaches 1 and the transition ends.
    advanceClock(1500);

    expect(latestControls).toMatchObject({
      phase: "work",
      phaseIndex: 1,
      progress: 1,
      direction: "none",
      isTransitioning: false
    });
    expect(latestProgress).toBe(1);
    expect(container.textContent).toContain('"progress":1');
    expect(container.textContent).toContain('"isTransitioning":false');
    expect(pendingFrameCount()).toBe(0);
  });

  it("reports the same in-flight progress to every useFlowProgress consumer", () => {
    let latestControls: FlowControls<TestPhase> | undefined;
    let firstProgress: number | undefined;
    let secondProgress: number | undefined;

    renderFlow(
      <>
        <ControlsProbe onRender={(controls) => (latestControls = controls)} />
        <ProgressProbe onRender={(progress) => (firstProgress = progress)} />
        <ProgressProbe onRender={(progress) => (secondProgress = progress)} />
      </>,
      undefined,
      { transition: { duration: 1000 } }
    );

    act(() => {
      latestControls?.next();
    });

    advanceClock(16);
    advanceClock(400);

    expect(firstProgress).toBeGreaterThan(0);
    expect(firstProgress).toBeLessThan(1);
    expect(secondProgress).toBe(firstProgress);
    expect(firstProgress).toBe(latestControls?.progress);
  });

  it("keeps stable machine consumers off frame-driven React snapshot updates", () => {
    let latestControls: FlowControls<TestPhase> | undefined;
    let machineRenderCount = 0;
    const progressFrames: number[] = [];

    renderFlow(
      <>
        <ControlsProbe onRender={(controls) => (latestControls = controls)} />
        <ProgressProbe onRender={(progress) => progressFrames.push(progress)} />
        <MachineProbe
          onRender={() => {
            machineRenderCount += 1;
          }}
        />
      </>,
      undefined,
      { transition: { duration: 1000 } }
    );

    expect(machineRenderCount).toBe(1);

    act(() => {
      latestControls?.next();
    });

    // Navigation starts a transition and updates reactive consumers, but the
    // stable machine boundary itself is unchanged.
    expect(machineRenderCount).toBe(1);
    expect(progressFrames.at(-1)).toBe(0);

    advanceClock(16);
    advanceClock(250);
    advanceClock(250);
    advanceClock(1500);

    expect(machineRenderCount).toBe(1);
    expect(progressFrames).toContain(0);
    expect(progressFrames.some((progress) => progress > 0 && progress < 1)).toBe(true);
    expect(progressFrames.at(-1)).toBe(1);
    expect(latestControls).toMatchObject({
      phase: "work",
      progress: 1,
      isTransitioning: false
    });
  });

  it("keeps useFlow().progress and useFlowProgress aligned across every transition frame", () => {
    let latestControls: FlowControls<TestPhase> | undefined;
    let latestSnapshot: (RenderedSnapshot & { progressHook: number }) | undefined;

    renderFlow(
      <>
        <ControlsProbe onRender={(controls) => (latestControls = controls)} />
        <ConsistencyProbe onRender={(snapshot) => (latestSnapshot = snapshot)} />
      </>,
      undefined,
      { transition: { duration: 1000 } }
    );

    act(() => {
      latestControls?.next();
    });

    expect(latestSnapshot?.progressHook).toBe(latestSnapshot?.progress);

    advanceClock(16); // baseline frame (delta 0)

    for (const deltaMs of [100, 150, 250, 500]) {
      advanceClock(deltaMs);
      expect(latestSnapshot?.progressHook).toBe(latestSnapshot?.progress);
    }

    expect(latestSnapshot).toMatchObject({
      phase: "work",
      progress: 1,
      progressHook: 1,
      isTransitioning: false
    });
  });

  it("completes an accepted navigation without a mounted useFlowFrame consumer", () => {
    let latestControls: FlowControls<TestPhase> | undefined;

    renderFlow(<ControlsProbe onRender={(controls) => (latestControls = controls)} />, undefined, {
      transition: { duration: 1000 }
    });

    act(() => {
      latestControls?.next();
    });

    expect(latestControls).toMatchObject({
      phase: "work",
      progress: 0,
      isTransitioning: true
    });

    advanceClock(16);
    advanceClock(1500);

    expect(latestControls).toMatchObject({
      phase: "work",
      phaseIndex: 1,
      progress: 1,
      direction: "none",
      isTransitioning: false,
      isLocked: false
    });
    expect(container.textContent).toContain('"progress":1');
    expect(container.textContent).toContain('"isTransitioning":false');
    // Scheduled clock work is cleaned up after completion.
    expect(pendingFrameCount()).toBe(0);
  });

  it("advances cooldown without a Canvas frame subscriber", () => {
    let latestControls: FlowControls<TestPhase> | undefined;

    renderFlow(<ControlsProbe onRender={(controls) => (latestControls = controls)} />, undefined, {
      transition: { duration: 100, cooldown: 300 }
    });

    act(() => {
      latestControls?.next();
    });

    // Baseline frame, then finish the 100ms transition; 300ms of cooldown remain.
    advanceClock(16);
    advanceClock(100);

    expect(latestControls).toMatchObject({ phase: "work", isTransitioning: false });
    // The clock keeps running to consume the remaining cooldown.
    expect(pendingFrameCount()).toBe(1);

    // Navigation is still blocked while the cooldown has not elapsed.
    act(() => {
      latestControls?.next();
    });

    expect(latestControls).toMatchObject({ phase: "work", isTransitioning: false });

    // Consume the remaining cooldown purely through the provider clock.
    advanceClock(300);

    expect(pendingFrameCount()).toBe(0);

    act(() => {
      latestControls?.next();
    });

    expect(latestControls).toMatchObject({ phase: "contact", isTransitioning: true });
  });

  it("keeps the completed React snapshot exactly stable across cooldown-only provider frames", () => {
    let latestControls: FlowControls<TestPhase> | undefined;

    renderFlow(<ControlsProbe onRender={(controls) => (latestControls = controls)} />, undefined, {
      transition: { duration: 100, cooldown: 300 }
    });

    act(() => {
      latestControls?.next();
    });

    advanceClock(16);
    advanceClock(100);

    const completedSnapshot = getRenderedSnapshot();

    expect(completedSnapshot).toEqual({
      phase: "work",
      phaseIndex: 1,
      progress: 1,
      direction: "none",
      isTransitioning: false,
      isLocked: false
    });

    // Cooldown-only provider frames must not mutate the completed public snapshot.
    advanceClock(150);
    expect(getRenderedSnapshot()).toEqual(completedSnapshot);

    // A new navigation request stays rejected while cooldown remains.
    act(() => {
      latestControls?.next();
    });
    expect(getRenderedSnapshot()).toEqual(completedSnapshot);

    advanceClock(150);
    expect(pendingFrameCount()).toBe(0);

    act(() => {
      latestControls?.next();
    });

    expect(getRenderedSnapshot()).toEqual({
      phase: "contact",
      phaseIndex: 2,
      progress: 0,
      direction: "next",
      isTransitioning: true,
      isLocked: false
    });
  });

  it("locks during an active provider-clocked transition, keeps completed cooldown-only frames stable while locked, and only accepts navigation once unlocked past the exact cooldown boundary", () => {
    let latestControls: FlowControls<TestPhase> | undefined;

    renderFlow(<ControlsProbe onRender={(controls) => (latestControls = controls)} />, undefined, {
      transition: { duration: 100, cooldown: 300 }
    });

    // Accept navigation through public controls, then lock during the active transition.
    act(() => {
      latestControls?.next();
    });
    act(() => {
      latestControls?.lock();
    });

    expect(latestControls).toMatchObject({
      phase: "work",
      progress: 0,
      direction: "next",
      isTransitioning: true,
      isLocked: true
    });

    // First RAF timestamp establishes the zero-delta baseline.
    advanceClock(16);

    // Advance to intermediate progress: lock does not pause the provider clock.
    advanceClock(50);

    expect(latestControls).toMatchObject({
      phase: "work",
      progress: 0.5,
      direction: "next",
      isTransitioning: true,
      isLocked: true
    });

    // Advance to exact raw completion: completion still occurs while locked.
    advanceClock(50);

    const completedLockedSnapshot = getRenderedSnapshot();

    expect(completedLockedSnapshot).toEqual({
      phase: "work",
      phaseIndex: 1,
      progress: 1,
      direction: "none",
      isTransitioning: false,
      isLocked: true
    });

    // Cooldown-only frames while locked must not mutate the completed snapshot.
    advanceClock(150);

    expect(getRenderedSnapshot()).toEqual(completedLockedSnapshot);
    expect(pendingFrameCount()).toBe(1);

    // Unlock before the cooldown boundary: navigation still stays rejected.
    act(() => {
      latestControls?.unlock();
    });

    const unlockedStillCoolingSnapshot = { ...completedLockedSnapshot, isLocked: false };

    expect(getRenderedSnapshot()).toEqual(unlockedStillCoolingSnapshot);

    act(() => {
      latestControls?.next();
    });

    expect(getRenderedSnapshot()).toEqual(unlockedStillCoolingSnapshot);

    advanceClock(149);

    act(() => {
      latestControls?.next();
    });

    expect(getRenderedSnapshot()).toEqual(unlockedStillCoolingSnapshot);
    expect(pendingFrameCount()).toBe(1);

    // Advance to the exact cooldown boundary: navigation is now accepted.
    advanceClock(1);

    expect(pendingFrameCount()).toBe(0);

    act(() => {
      latestControls?.next();
    });

    expect(getRenderedSnapshot()).toEqual({
      phase: "contact",
      phaseIndex: 2,
      progress: 0,
      direction: "next",
      isTransitioning: true,
      isLocked: false
    });
  });

  it("keeps two React consumers aligned on the full public snapshot through accepted start, intermediate progress, and completion", () => {
    const toSnapshot = (controls: FlowControls<TestPhase>): RenderedSnapshot => ({
      phase: controls.phase,
      phaseIndex: controls.phaseIndex,
      progress: controls.progress,
      direction: controls.direction,
      isTransitioning: controls.isTransitioning,
      isLocked: controls.isLocked
    });

    let latestControls: FlowControls<TestPhase> | undefined;
    let firstSnapshot: RenderedSnapshot | undefined;
    let secondSnapshot: RenderedSnapshot | undefined;

    renderFlow(
      <>
        <ControlsProbe
          onRender={(controls) => {
            latestControls = controls;
            firstSnapshot = toSnapshot(controls);
          }}
        />
        <ControlsProbe onRender={(controls) => (secondSnapshot = toSnapshot(controls))} />
      </>,
      undefined,
      { transition: { duration: 1000 } }
    );

    act(() => {
      latestControls?.next();
    });

    expect(firstSnapshot).toEqual({
      phase: "work",
      phaseIndex: 1,
      progress: 0,
      direction: "next",
      isTransitioning: true,
      isLocked: false
    });
    expect(secondSnapshot).toEqual(firstSnapshot);

    advanceClock(16);
    advanceClock(250);

    expect(firstSnapshot).toEqual({
      phase: "work",
      phaseIndex: 1,
      progress: 0.25,
      direction: "next",
      isTransitioning: true,
      isLocked: false
    });
    expect(secondSnapshot).toEqual(firstSnapshot);

    advanceClock(750);

    expect(firstSnapshot).toEqual({
      phase: "work",
      phaseIndex: 1,
      progress: 1,
      direction: "none",
      isTransitioning: false,
      isLocked: false
    });
    expect(secondSnapshot).toEqual(firstSnapshot);
  });

  it("cancels scheduled clock work when the provider unmounts", () => {
    let latestControls: FlowControls<TestPhase> | undefined;

    renderFlow(<ControlsProbe onRender={(controls) => (latestControls = controls)} />, undefined, {
      transition: { duration: 1000 }
    });

    act(() => {
      latestControls?.next();
    });

    expect(pendingFrameCount()).toBe(1);

    // Unmount the provider subtree.
    act(() => {
      root?.render(<output data-testid="empty">empty</output>);
    });

    expect(pendingFrameCount()).toBe(0);
  });

  it("does not create duplicate clocks under React Strict Mode setup and cleanup", () => {
    let latestControls: FlowControls<TestPhase> | undefined;
    const machineContexts: NonNullable<React.ContextType<typeof FlowMachineContext>>[] = [];

    act(() => {
      root?.render(
        <React.StrictMode>
          <FlowProvider phases={phases} transition={{ duration: 1000 }}>
            <ControlsProbe onRender={(controls) => (latestControls = controls)} />
            <MachineProbe onRender={(value) => machineContexts.push(value)} />
          </FlowProvider>
        </React.StrictMode>
      );
    });

    const committedContext = machineContexts.at(-1);

    act(() => {
      root?.render(
        <React.StrictMode>
          <FlowProvider phases={[...phases]} transition={{ duration: 1000 }}>
            <ControlsProbe onRender={(controls) => (latestControls = controls)} />
            <MachineProbe onRender={(value) => machineContexts.push(value)} />
          </FlowProvider>
        </React.StrictMode>
      );
    });

    expect(machineContexts.at(-1)).toBe(committedContext);

    act(() => {
      latestControls?.next();
    });

    // Exactly one clock is scheduled despite Strict Mode double setup/cleanup.
    expect(pendingFrameCount()).toBe(1);

    advanceClock(16);
    advanceClock(1500);

    expect(latestControls).toMatchObject({
      phase: "work",
      progress: 1,
      isTransitioning: false
    });
    expect(pendingFrameCount()).toBe(0);
  });

  it("preserves state and one clock across equivalent inline configuration renders", () => {
    let latestControls: FlowControls<TestPhase> | undefined;
    let context: NonNullable<React.ContextType<typeof FlowMachineContext>> | undefined;
    const easing = (progress: number) => progress;
    const children = (
      <>
        <ControlsProbe onRender={(controls) => (latestControls = controls)} />
        <MachineProbe onRender={(value) => (context = value)} />
      </>
    );

    renderInlineFlow({
      children,
      transition: { duration: 1000, easing }
    });

    act(() => {
      latestControls?.next();
    });
    advanceClock(16);
    advanceClock(250);
    act(() => {
      latestControls?.lock();
    });

    const initialMachine = context?.machine;
    const initialContext = context;
    const inFlightSnapshot = { ...latestControls };
    expect(pendingFrameCount()).toBe(1);

    renderInlineFlow({
      children,
      transition: { duration: 1000, easing }
    });

    expect(context?.machine).toBe(initialMachine);
    expect(context).toBe(initialContext);
    expect(latestControls).toMatchObject({
      phase: inFlightSnapshot.phase,
      phaseIndex: inFlightSnapshot.phaseIndex,
      progress: inFlightSnapshot.progress,
      direction: inFlightSnapshot.direction,
      isTransitioning: inFlightSnapshot.isTransitioning,
      isLocked: true
    });
    expect(pendingFrameCount()).toBe(1);
  });

  it("preserves provider cooldown across equivalent inline configuration renders", () => {
    let latestControls: FlowControls<TestPhase> | undefined;

    renderInlineFlow({
      children: <ControlsProbe onRender={(controls) => (latestControls = controls)} />,
      transition: { duration: 100, cooldown: 300 }
    });

    expect(latestControls?.isCoolingDown).toBe(false);

    act(() => {
      latestControls?.next();
    });
    advanceClock(16);
    advanceClock(100);
    advanceClock(150);

    expect(latestControls?.isCoolingDown).toBe(true);

    renderInlineFlow({
      children: <ControlsProbe onRender={(controls) => (latestControls = controls)} />,
      transition: { duration: 100, cooldown: 300 }
    });

    act(() => {
      latestControls?.next();
    });
    expect(latestControls).toMatchObject({ phase: "work", isTransitioning: false });
    expect(latestControls?.isCoolingDown).toBe(true);
    expect(pendingFrameCount()).toBe(1);

    advanceClock(149);
    act(() => {
      latestControls?.next();
    });
    expect(latestControls).toMatchObject({ phase: "work", isTransitioning: false });

    advanceClock(1);
    expect(pendingFrameCount()).toBe(0);
    act(() => {
      latestControls?.next();
    });
    expect(latestControls).toMatchObject({ phase: "contact", isTransitioning: true });
  });

  it("ignores material timing changes without a remount", () => {
    let latestControls: FlowControls<TestPhase> | undefined;
    let context: NonNullable<React.ContextType<typeof FlowMachineContext>> | undefined;
    const children = (
      <>
        <ControlsProbe onRender={(controls) => (latestControls = controls)} />
        <MachineProbe onRender={(value) => (context = value)} />
      </>
    );

    renderInlineFlow({ children, transitionDurationMs: 1000 });

    act(() => {
      latestControls?.next();
    });
    advanceClock(16);
    advanceClock(250);

    const machine = context?.machine;
    const progress = latestControls?.progress;

    renderInlineFlow({ children, transitionDurationMs: 500 });

    expect(context?.machine).toBe(machine);
    expect(latestControls).toMatchObject({
      phase: "work",
      progress,
      isTransitioning: true
    });

    advanceClock(250);
    expect(latestControls?.progress).toBe(0.5);
  });

  it("remounts from active normal motion to reduced zero-duration config with fresh state and cooldown", () => {
    let latestControls: FlowControls<TestPhase> | undefined;
    let context: NonNullable<React.ContextType<typeof FlowMachineContext>> | undefined;
    const children = (
      <>
        <ControlsProbe onRender={(controls) => (latestControls = controls)} />
        <MachineProbe onRender={(value) => (context = value)} />
      </>
    );

    renderInlineFlow({
      providerKey: "normal",
      children,
      transition: { duration: 1000, cooldown: 600 }
    });

    act(() => {
      latestControls?.next();
    });
    advanceClock(16);
    advanceClock(250);
    act(() => {
      latestControls?.lock();
    });

    const oldMachine = context?.machine;

    expect(latestControls).toMatchObject({
      phase: "work",
      phaseIndex: 1,
      progress: 0.25,
      direction: "next",
      isTransitioning: true,
      isLocked: true
    });
    expect(pendingFrameCount()).toBe(1);

    renderInlineFlow({
      providerKey: "reduced",
      children,
      transition: { duration: 0, cooldown: 240 }
    });

    expect(context?.machine).not.toBe(oldMachine);
    expect(pendingFrameCount()).toBe(0);
    expect(latestControls).toMatchObject({
      phase: "intro",
      phaseIndex: 0,
      progress: 0,
      direction: "none",
      isTransitioning: false,
      isCoolingDown: false,
      isLocked: false
    });

    act(() => {
      latestControls?.next();
    });

    expect(latestControls).toMatchObject({
      phase: "work",
      phaseIndex: 1,
      progress: 1,
      direction: "none",
      isTransitioning: false,
      isCoolingDown: true,
      isLocked: false
    });
    expect(pendingFrameCount()).toBe(1);

    runFrameAt(1000);
    runFrameAt(1239);

    act(() => {
      latestControls?.next();
    });

    expect(latestControls).toMatchObject({
      phase: "work",
      phaseIndex: 1,
      progress: 1,
      direction: "none",
      isTransitioning: false
    });
    expect(pendingFrameCount()).toBe(1);

    runFrameAt(1240);

    expect(pendingFrameCount()).toBe(0);

    act(() => {
      latestControls?.next();
    });

    expect(latestControls).toMatchObject({
      phase: "contact",
      phaseIndex: 2,
      progress: 1,
      direction: "none",
      isTransitioning: false
    });
    expect(pendingFrameCount()).toBe(1);
  });

  it("remounts with a new machine and cancels old clock when the provider key changes", () => {
    let latestControls: FlowControls<TestPhase> | undefined;
    let context: NonNullable<React.ContextType<typeof FlowMachineContext>> | undefined;
    const children = (
      <>
        <ControlsProbe onRender={(controls) => (latestControls = controls)} />
        <MachineProbe onRender={(value) => (context = value)} />
      </>
    );

    renderInlineFlow({ providerKey: "v1", children, transitionDurationMs: 1000 });

    act(() => {
      latestControls?.next();
      latestControls?.lock();
    });
    advanceClock(16);
    advanceClock(250);

    const oldMachine = context?.machine;
    expect(pendingFrameCount()).toBe(1);

    renderInlineFlow({
      providerKey: "v2",
      children,
      initialPhase: "contact",
      transitionDurationMs: 500
    });

    expect(context?.machine).not.toBe(oldMachine);
    expect(pendingFrameCount()).toBe(0);
    expect(latestControls).toMatchObject({
      phase: "contact",
      phaseIndex: 2,
      progress: 0,
      direction: "none",
      isTransitioning: false,
      isLocked: false
    });

    act(() => {
      latestControls?.prev();
    });
    advanceClock(16);
    advanceClock(250);

    expect(latestControls).toMatchObject({
      phase: "work",
      progress: 0.5,
      direction: "prev",
      isTransitioning: true
    });
  });
});

// Evidence for #397/#399: can application code derive an accepted source/target
// pair using only the current public useFlow observation plus its own
// previous-phase tracking? No package API addition is used here.
describe("FlowProvider application-owned previous-phase evidence for non-adjacent goTo", () => {
  const applicationPhases = ["intro", "overview", "detail", "contact"] as const;
  type ApplicationPhase = (typeof applicationPhases)[number];

  type TransitionTrace = {
    source: ApplicationPhase;
    target: ApplicationPhase;
    direction: FlowDirection;
  } | null;

  // Derived state during render: previousPhaseRef holds the last observed
  // public phase, and the trace updates only when the observed phase actually
  // changes, never merely because a navigation method was called.
  function PreviousPhaseTraceProbe({
    onRender
  }: {
    onRender: (trace: TransitionTrace, controls: FlowControls<ApplicationPhase>) => void;
  }) {
    const controls = useFlow<ApplicationPhase>();
    const previousPhaseRef = useRef(controls.phase);
    const [trace, setTrace] = useState<TransitionTrace>(null);

    if (previousPhaseRef.current !== controls.phase) {
      setTrace({
        source: previousPhaseRef.current,
        target: controls.phase,
        direction: controls.direction
      });
      previousPhaseRef.current = controls.phase;
    }

    onRender(trace, controls);

    return null;
  }

  beforeEach(() => {
    installFrameClock();
  });

  afterEach(() => {
    uninstallFrameClock();
  });

  it("derives an accepted source/target/direction trace from application-owned previous-phase tracking", () => {
    let latestTrace: TransitionTrace = null;
    let latestControls: FlowControls<ApplicationPhase> | undefined;

    act(() => {
      root?.render(
        <FlowProvider phases={applicationPhases} transition={{ duration: 100, cooldown: 50 }}>
          <PreviousPhaseTraceProbe
            onRender={(trace, controls) => {
              latestTrace = trace;
              latestControls = controls;
            }}
          />
        </FlowProvider>
      );
    });

    // 1. Initial state has no accepted transition trace.
    expect(latestTrace).toBeNull();

    // 2. Accepted forward non-adjacent goTo records intro -> contact.
    act(() => {
      latestControls?.goTo("contact");
    });

    expect(latestTrace).toEqual({ source: "intro", target: "contact", direction: "next" });

    // 3. A rejected request during the active transition does not change the trace.
    act(() => {
      latestControls?.goTo("overview");
    });

    expect(latestTrace).toEqual({ source: "intro", target: "contact", direction: "next" });

    // Complete the forward transition and its cooldown through the provider-owned clock.
    advanceClock(16);
    advanceClock(100);
    advanceClock(50);

    expect(latestControls).toMatchObject({ phase: "contact", isTransitioning: false });
    expect(latestTrace).toEqual({ source: "intro", target: "contact", direction: "next" });

    // 4. After completion, accepted reverse non-adjacent goTo records contact -> overview.
    act(() => {
      latestControls?.goTo("overview");
    });

    expect(latestTrace).toEqual({ source: "contact", target: "overview", direction: "prev" });

    advanceClock(16);
    advanceClock(100);
    advanceClock(50);

    // 5. A same-phase request does not change the trace.
    act(() => {
      latestControls?.goTo("overview");
    });

    expect(latestTrace).toEqual({ source: "contact", target: "overview", direction: "prev" });
  });
});

// Regression coverage for #516: useFlow() stays reactive, but the five commands
// it returns must be usable as Effect dependencies without re-running those
// Effects on every published snapshot.
describe("FlowProvider command references", () => {
  const commandNames = ["next", "prev", "goTo", "lock", "unlock"] as const;
  type Commands = Pick<FlowControls<TestPhase>, (typeof commandNames)[number]>;

  // Bounds a self-sustaining Effect loop so a regression fails instead of hanging.
  const EFFECT_RUN_LIMIT = 20;

  function pickCommands(controls: FlowControls<TestPhase> | undefined): Commands {
    if (controls === undefined) {
      throw new Error("missing controls");
    }

    const { next, prev, goTo, lock, unlock } = controls;

    return { next, prev, goTo, lock, unlock };
  }

  beforeEach(() => {
    installFrameClock();
  });

  afterEach(() => {
    uninstallFrameClock();
  });

  it("keeps all five commands stable across snapshot updates and provider rerenders", () => {
    const renders: FlowControls<TestPhase>[] = [];
    const latest = () => renders.at(-1);
    const renderProvider = () => {
      renderInlineFlow({
        children: <ControlsProbe onRender={(controls) => renders.push(controls)} />,
        transition: { duration: 100, cooldown: 50 }
      });
    };

    renderProvider();

    // Every step below goes through the commands captured on the first render, so
    // the test also proves that they keep acting on the current machine state.
    const commands = pickCommands(latest());
    const run = <TResult,>(command: () => TResult): TResult => {
      let result: TResult | undefined;

      act(() => {
        result = command();
      });

      return result as TResult;
    };

    // Rejected at the first boundary, then accepted.
    expect(run(commands.prev)).toBe(false);
    expect(run(commands.next)).toBe(true);
    expect(latest()).toMatchObject({ phase: "work", progress: 0, isTransitioning: true });

    // Rejected during the active transition, across several transition frames.
    expect(run(() => commands.goTo("contact"))).toBe(false);
    advanceClock(16);
    advanceClock(25);
    expect(latest()?.progress).toBe(0.25);
    advanceClock(25);
    expect(latest()?.progress).toBe(0.5);

    // Completion, cooldown rejection, and cooldown expiry.
    advanceClock(50);
    expect(latest()).toMatchObject({ progress: 1, isTransitioning: false, isCoolingDown: true });
    expect(run(commands.next)).toBe(false);
    advanceClock(50);
    expect(latest()?.isCoolingDown).toBe(false);

    // Manual lock, rejection while locked, and unlock.
    run(commands.lock);
    expect(latest()?.isLocked).toBe(true);
    expect(run(commands.next)).toBe(false);
    run(commands.unlock);
    expect(latest()?.isLocked).toBe(false);

    // An unknown target still throws.
    expect(() => commands.goTo("missing" as TestPhase)).toThrow("Unknown phase: missing.");

    // Ordinary parent rerender with fresh but equivalent configuration.
    renderProvider();
    expect(run(() => commands.goTo("intro"))).toBe(true);
    expect(latest()).toMatchObject({ phase: "intro", direction: "prev", isTransitioning: true });

    for (const name of commandNames) {
      expect(new Set(renders.map((controls) => controls[name])).size, name).toBe(1);
    }
  });

  it.each([
    ["ordinary", false],
    ["Strict Mode", true]
  ] as const)(
    "settles a declarative lock Effect with complete dependencies in %s rendering",
    (_mode, strict) => {
      let latestControls: FlowControls<TestPhase> | undefined;
      let effectRuns = 0;

      function DeclarativeLock({ blocked }: { blocked: boolean }) {
        const { lock, unlock } = useFlow<TestPhase>();

        useEffect(() => {
          effectRuns += 1;

          if (effectRuns > EFFECT_RUN_LIMIT) {
            return;
          }

          if (blocked) {
            lock();
          } else {
            unlock();
          }
        }, [blocked, lock, unlock]);

        return null;
      }

      const renderBlocked = (blocked: boolean): void => {
        const flow = (
          <FlowProvider phases={phases} transition={{ duration: 100 }}>
            <DeclarativeLock blocked={blocked} />
            <ControlsProbe onRender={(controls) => (latestControls = controls)} />
          </FlowProvider>
        );

        act(() => {
          root?.render(strict ? <React.StrictMode>{flow}</React.StrictMode> : flow);
        });
      };

      renderBlocked(true);

      // Development Strict Mode intentionally replays the mount Effect once.
      expect(effectRuns).toBeLessThanOrEqual(strict ? 2 : 1);
      expect(latestControls?.isLocked).toBe(true);

      const runsAfterMount = effectRuns;

      renderBlocked(true);
      expect(effectRuns).toBe(runsAfterMount);

      act(() => {
        expect(latestControls?.next()).toBe(false);
      });
      expect(latestControls?.phase).toBe("intro");

      renderBlocked(false);
      expect(effectRuns).toBe(runsAfterMount + 1);
      expect(latestControls?.isLocked).toBe(false);

      act(() => {
        expect(latestControls?.next()).toBe(true);
      });
      expect(pendingFrameCount()).toBe(1);
      advanceClock(16);
      advanceClock(50);
      advanceClock(50);
      expect(latestControls).toMatchObject({ phase: "work", progress: 1, isTransitioning: false });
      expect(effectRuns).toBe(runsAfterMount + 1);

      renderBlocked(true);
      expect(effectRuns).toBe(runsAfterMount + 2);
      expect(latestControls?.isLocked).toBe(true);
    }
  );

  it("keeps a custom input subscription and its local state through snapshot updates", () => {
    const inputSource = new EventTarget();
    const results: boolean[] = [];
    let latestControls: FlowControls<TestPhase> | undefined;
    let subscriptions = 0;
    let cleanups = 0;

    // Requests navigation on every third step, accumulating inside the Effect.
    function CustomInput() {
      const { next } = useFlow<TestPhase>();

      useEffect(() => {
        let steps = 0;
        const handleStep = (): void => {
          steps += 1;

          if (steps === 3) {
            steps = 0;
            results.push(next());
          }
        };

        subscriptions += 1;
        inputSource.addEventListener("step", handleStep);

        return () => {
          cleanups += 1;
          inputSource.removeEventListener("step", handleStep);
        };
      }, [next]);

      return null;
    }

    const step = (): void => {
      act(() => {
        inputSource.dispatchEvent(new Event("step"));
      });
    };

    renderFlow(
      <>
        <CustomInput />
        <ControlsProbe onRender={(controls) => (latestControls = controls)} />
      </>,
      undefined,
      { transition: { duration: 100 } }
    );

    act(() => {
      latestControls?.next();
    });
    advanceClock(16);
    step();
    advanceClock(50);
    step();
    advanceClock(50);
    expect(latestControls).toMatchObject({ phase: "work", isTransitioning: false });
    expect(subscriptions).toBe(1);

    // The steps taken during the transition still count toward this request.
    step();
    expect(results).toEqual([true]);
    expect(latestControls).toMatchObject({ phase: "contact", isTransitioning: true });

    step();
    step();
    step();
    expect(results).toEqual([true, false]);
    expect(subscriptions).toBe(1);
    expect(cleanups).toBe(0);
  });

  it("creates new commands on a keyed remount", () => {
    let latestControls: FlowControls<TestPhase> | undefined;
    const children = <ControlsProbe onRender={(controls) => (latestControls = controls)} />;

    renderInlineFlow({ providerKey: "v1", children });
    const previousCommands = pickCommands(latestControls);

    renderInlineFlow({ providerKey: "v2", children });
    const nextCommands = pickCommands(latestControls);

    for (const name of commandNames) {
      expect(nextCommands[name], name).not.toBe(previousCommands[name]);
    }
  });

  it("keeps commands isolated between sibling providers", () => {
    let firstControls: FlowControls<TestPhase> | undefined;
    let secondControls: FlowControls<TestPhase> | undefined;

    act(() => {
      root?.render(
        <>
          <FlowProvider phases={phases}>
            <ControlsProbe onRender={(controls) => (firstControls = controls)} />
          </FlowProvider>
          <FlowProvider phases={phases}>
            <ControlsProbe onRender={(controls) => (secondControls = controls)} />
          </FlowProvider>
        </>
      );
    });

    const firstCommands = pickCommands(firstControls);
    const secondCommands = pickCommands(secondControls);

    for (const name of commandNames) {
      expect(firstCommands[name], name).not.toBe(secondCommands[name]);
    }

    act(() => {
      firstCommands.next();
      secondCommands.lock();
    });

    expect(firstControls).toMatchObject({ phase: "work", isLocked: false });
    expect(secondControls).toMatchObject({ phase: "intro", isLocked: true });
  });
});

// Regression coverage for #519. React cleans up a removed tree parent first, so a
// descendant Effect cleanup can call a flow command after its provider was disposed.
// It sets Effects up child first, so in a Strict Mode replay descendants also call
// commands before their still-mounted provider has set itself up again.
describe("FlowProvider disposal", () => {
  type Commands = Pick<FlowControls<TestPhase>, "next" | "prev" | "goTo" | "lock" | "unlock">;
  type CommandCallback = (commands: Commands) => void;

  function EffectCommands({
    onSetup,
    onCleanup
  }: {
    onSetup?: CommandCallback;
    onCleanup?: CommandCallback;
  }) {
    const { next, prev, goTo, lock, unlock } = useFlow<TestPhase>();

    useEffect(() => {
      const commands = { next, prev, goTo, lock, unlock };

      onSetup?.(commands);

      return () => onCleanup?.(commands);
    }, [goTo, lock, next, onCleanup, onSetup, prev, unlock]);

    return null;
  }

  function removeProvider(): void {
    act(() => {
      root?.render(<output data-testid="empty">empty</output>);
    });
  }

  const unlockOnCleanup: CommandCallback = ({ unlock }) => unlock();

  beforeEach(() => {
    installFrameClock();
  });

  afterEach(() => {
    uninstallFrameClock();
  });

  it.each([
    [
      "an active transition",
      { duration: 100, cooldown: 50 },
      [16, 40],
      { isTransitioning: true, isCoolingDown: false }
    ],
    [
      "provider cooldown",
      { duration: 100, cooldown: 50 },
      [16, 110],
      { isTransitioning: false, isCoolingDown: true }
    ],
    [
      "cooldown after a zero-duration navigation",
      { duration: 0, cooldown: 50 },
      [16, 10],
      { isTransitioning: false, isCoolingDown: true }
    ]
  ] as const)(
    "leaves no clock running when a descendant cleanup calls unlock during %s",
    (_state, transition, frames, expectedState) => {
      let latestControls: FlowControls<TestPhase> | undefined;

      renderFlow(
        <>
          <ControlsProbe onRender={(controls) => (latestControls = controls)} />
          <EffectCommands onCleanup={unlockOnCleanup} />
        </>,
        undefined,
        { transition }
      );

      act(() => {
        latestControls?.next();
        latestControls?.lock();
      });
      frames.forEach(advanceClock);
      expect(latestControls).toMatchObject({ phase: "work", isLocked: true, ...expectedState });
      expect(pendingFrameCount()).toBe(1);

      removeProvider();
      expect(pendingFrameCount()).toBe(0);
    }
  );

  it("leaves no clock running when a descendant cleanup navigates an idle flow", () => {
    const navigateOnCleanup: CommandCallback = ({ next }) => {
      next();
    };

    renderFlow(<EffectCommands onCleanup={navigateOnCleanup} />, undefined, {
      transition: { duration: 100 }
    });
    expect(pendingFrameCount()).toBe(0);

    removeProvider();
    expect(pendingFrameCount()).toBe(0);
  });

  it("neither schedules frames nor publishes snapshots for commands captured before unmount", () => {
    let commands: Commands | undefined;
    let context: NonNullable<React.ContextType<typeof FlowMachineContext>> | undefined;

    renderFlow(
      <>
        <ControlsProbe onRender={(controls) => (commands = controls)} />
        <MachineProbe onRender={(value) => (context = value)} />
      </>,
      undefined,
      { transition: { duration: 100, cooldown: 50 } }
    );
    removeProvider();

    // React ignores state updates for an unmounted component without a warning.
    // Every publication reads a machine snapshot first, so observe that read.
    const readSnapshot = vi.spyOn(context!.machine, "getSnapshot");

    act(() => {
      commands?.next();
      commands?.prev();
      commands?.goTo("contact");
      commands?.lock();
      commands?.unlock();
    });

    expect(pendingFrameCount()).toBe(0);
    expect(readSnapshot).not.toHaveBeenCalled();
  });

  it("keeps a remounted provider independent of the disposed one", () => {
    let latestControls: FlowControls<TestPhase> | undefined;
    const children = (
      <>
        <ControlsProbe onRender={(controls) => (latestControls = controls)} />
        <EffectCommands onCleanup={unlockOnCleanup} />
      </>
    );
    const transition = { duration: 100 };

    renderInlineFlow({ providerKey: "v1", children, transition });
    act(() => {
      latestControls?.next();
    });
    advanceClock(16);
    advanceClock(40);

    const disposedNext = latestControls?.next;

    renderInlineFlow({ providerKey: "v2", children, transition });
    expect(pendingFrameCount()).toBe(0);
    expect(latestControls).toMatchObject({ phase: "intro", isTransitioning: false });

    act(() => {
      disposedNext?.();
      latestControls?.goTo("contact");
    });
    expect(pendingFrameCount()).toBe(1);
    advanceClock(16);
    advanceClock(100);
    expect(latestControls).toMatchObject({ phase: "contact", progress: 1, isTransitioning: false });
    expect(pendingFrameCount()).toBe(0);
  });

  it("still applies commands from a descendant cleanup while the provider stays mounted", () => {
    let latestControls: FlowControls<TestPhase> | undefined;
    const lockOnSetup: CommandCallback = ({ lock }) => lock();
    const unlockAndNavigateOnCleanup: CommandCallback = ({ unlock, next }) => {
      unlock();
      next();
    };
    const renderChild = (isMounted: boolean): void => {
      renderFlow(
        <>
          <ControlsProbe onRender={(controls) => (latestControls = controls)} />
          {isMounted ? (
            <EffectCommands onSetup={lockOnSetup} onCleanup={unlockAndNavigateOnCleanup} />
          ) : null}
        </>,
        undefined,
        { transition: { duration: 100 } }
      );
    };

    renderChild(true);
    expect(latestControls).toMatchObject({ phase: "intro", isLocked: true });

    renderChild(false);
    expect(latestControls).toMatchObject({ phase: "work", isLocked: false, isTransitioning: true });
    expect(pendingFrameCount()).toBe(1);

    // The same cleanup during a transition publishes its change and keeps one clock.
    renderChild(true);
    advanceClock(16);
    advanceClock(50);
    expect(latestControls).toMatchObject({ progress: 0.5, isLocked: true });
    renderChild(false);
    expect(latestControls).toMatchObject({ progress: 0.5, isLocked: false });
    expect(pendingFrameCount()).toBe(1);

    advanceClock(50);
    expect(latestControls).toMatchObject({ phase: "work", progress: 1, isTransitioning: false });
    expect(pendingFrameCount()).toBe(0);
  });

  describe.each([
    ["ordinary", false],
    ["Strict Mode", true]
  ] as const)("with mount-time descendant commands in %s rendering", (_mode, strict) => {
    let latestControls: FlowControls<TestPhase> | undefined;

    function renderMountCommand(
      transition: { duration: number; cooldown?: number },
      onSetup: CommandCallback,
      onCleanup: CommandCallback
    ): void {
      const flow = (
        <FlowProvider phases={phases} transition={transition}>
          <ControlsProbe onRender={(controls) => (latestControls = controls)} />
          <EffectCommands onSetup={onSetup} onCleanup={onCleanup} />
        </FlowProvider>
      );

      act(() => {
        root?.render(strict ? <React.StrictMode>{flow}</React.StrictMode> : flow);
      });
    }

    it("runs an accepted transition on one clock", () => {
      renderMountCommand(
        { duration: 100, cooldown: 50 },
        ({ next }) => void next(),
        unlockOnCleanup
      );

      expect(latestControls).toMatchObject({ phase: "work", progress: 0, isTransitioning: true });
      expect(pendingFrameCount()).toBe(1);
      advanceClock(16);
      advanceClock(50);
      expect(latestControls?.progress).toBe(0.5);
      expect(pendingFrameCount()).toBe(1);
      advanceClock(100);
      expect(latestControls).toMatchObject({ isTransitioning: false, isCoolingDown: false });
      expect(pendingFrameCount()).toBe(0);

      removeProvider();
      expect(pendingFrameCount()).toBe(0);
    });

    it("publishes the latest lock and phase", () => {
      let setups = 0;

      // Ends in a different state on each setup, so the replayed one must be published.
      renderMountCommand(
        { duration: 0 },
        ({ lock, next }) => {
          setups += 1;
          next();
          lock();
        },
        unlockOnCleanup
      );

      expect(setups).toBe(strict ? 2 : 1);
      expect(latestControls).toMatchObject({ phase: strict ? "contact" : "work", isLocked: true });
    });
  });
});
