// Executable evidence for docs/guides/composition.md (#518). The recipe components
// below mirror the guide. They use only the package root entry, React, and
// @react-three/fiber, so keep them in step with the guide when either changes.
import {
  StrictMode,
  act,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState
} from "react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FlowFrameState } from ".";
import type { MinimalElement } from "./test-utils/minimalDom";
import { installMinimalDom, windowTarget } from "./test-utils/minimalDom";
import { createFlowTestHarness } from "./test-utils/renderFlow";

installMinimalDom();

const { createRoot } = await import("react-dom/client");
const { createRoot: createR3FRoot, useThree } = await import("@react-three/fiber");
const { FlowProvider, useFlow, useFlowFrame } = await import(".");

const phases = ["intro", "work", "contact"] as const;
type Phase = (typeof phases)[number];
type Controls = ReturnType<typeof useFlow<Phase>>;

// ---------------------------------------------------------------------------
// Recipe 1: custom input sources

type Dial = {
  subscribe: (onStep: (step: 1 | -1) => void) => () => void;
  pulse: () => void;
};

function DialInput({ dial }: { dial: Dial }) {
  const { next, prev } = useFlow<Phase>();

  useEffect(() => {
    let turned = 0;

    return dial.subscribe((step) => {
      turned += step;

      if (Math.abs(turned) < 3) {
        return;
      }

      const accepted = turned > 0 ? next() : prev();
      turned = 0;

      if (accepted) {
        dial.pulse();
      }
    });
  }, [dial, next, prev]);

  return null;
}

function EndKeyInput() {
  const { goTo } = useFlow<Phase>();

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      const isEditing =
        event.target instanceof Element &&
        event.target.closest("input, textarea, select, [contenteditable]") !== null;

      if (event.key !== "End" || isEditing) {
        return;
      }

      if (goTo("contact") && event.cancelable) {
        event.preventDefault();
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [goTo]);

  return null;
}

function CueInput({ loadCue }: { loadCue: () => Promise<Phase> }) {
  const { goTo } = useFlow<Phase>();

  useEffect(() => {
    let active = true;

    void loadCue().then((phase) => {
      if (active) {
        goTo(phase);
      }
    });

    return () => {
      active = false;
    };
  }, [goTo, loadCue]);

  return null;
}

// ---------------------------------------------------------------------------
// Recipe 2: declarative locking and multiple lock owners

function FlowLock({ blocked }: { blocked: boolean }) {
  const { lock, unlock } = useFlow<Phase>();

  useEffect(() => {
    if (blocked) {
      lock();
    } else {
      unlock();
    }
  }, [blocked, lock, unlock]);

  return null;
}

type HoldLock = () => () => void;

const HoldLockContext = createContext<HoldLock | null>(null);

function FlowLockOwners({ children }: { children: ReactNode }) {
  const [holds, setHolds] = useState<ReadonlySet<symbol>>(() => new Set());

  const holdLock = useCallback<HoldLock>(() => {
    const hold = Symbol("flow lock hold");
    setHolds((current) => new Set([...current, hold]));

    return () => {
      setHolds((current) => new Set([...current].filter((entry) => entry !== hold)));
    };
  }, []);

  return (
    <HoldLockContext.Provider value={holdLock}>
      <FlowLock blocked={holds.size > 0} />
      {children}
    </HoldLockContext.Provider>
  );
}

function useFlowLockHold(held: boolean): void {
  const holdLock = useContext(HoldLockContext);

  if (holdLock === null) {
    throw new Error("useFlowLockHold must be used inside FlowLockOwners.");
  }

  useEffect(() => (held ? holdLock() : undefined), [held, holdLock]);
}

// ---------------------------------------------------------------------------
// Recipe 3: lifecycle observations

type FlowObserverProps = {
  onTarget: (phase: Phase) => void;
  onArrive: (phase: Phase) => void;
  onCooldownEnd: () => void;
};

function FlowObserver({ onTarget, onArrive, onCooldownEnd }: FlowObserverProps) {
  const { phase, isTransitioning, isCoolingDown } = useFlow<Phase>();
  const arrivedPhaseRef = useRef(phase);
  const wasCoolingDownRef = useRef(isCoolingDown);

  useEffect(() => {
    onTarget(phase);
  }, [onTarget, phase]);

  useEffect(() => {
    if (isTransitioning || arrivedPhaseRef.current === phase) {
      return;
    }

    arrivedPhaseRef.current = phase;
    onArrive(phase);
  }, [isTransitioning, onArrive, phase]);

  useEffect(() => {
    if (wasCoolingDownRef.current && !isCoolingDown) {
      onCooldownEnd();
    }

    wasCoolingDownRef.current = isCoolingDown;
  }, [isCoolingDown, onCooldownEnd]);

  return null;
}

// ---------------------------------------------------------------------------
// Recipe 4: R3F demand rendering

function FlowInvalidator() {
  const { phase, progress, isTransitioning } = useFlow<Phase>();
  const invalidate = useThree((state) => state.invalidate);

  useEffect(() => {
    invalidate();
  }, [invalidate, isTransitioning, phase, progress]);

  return null;
}

// ---------------------------------------------------------------------------
// Shared harness

const { getRoot, renderFlow } = createFlowTestHarness<Phase>({ createRoot, phases });

type Transition = { duration: number; cooldown?: number; easing?: (progress: number) => number };

// React replays mount Effects only when StrictMode wraps the newly mounted root.
function renderStrictFlow(children: ReactNode, transition: Transition = { duration: 0 }): void {
  act(() => {
    getRoot()?.render(
      <StrictMode>
        <FlowProvider phases={phases} transition={transition}>
          {children}
        </FlowProvider>
      </StrictMode>
    );
  });
}

// One deterministic requestAnimationFrame queue serves both the provider clock and
// the real R3F frame loop, as the browser's queue does.
const frameCallbacks = new Map<number, FrameRequestCallback>();
let nextFrameId = 1;
let frameNow = 0;

// Fails a self-sustaining Effect or render loop instead of hanging the run.
const RENDER_LIMIT = 100;

let controls: Controls;
let renders = 0;

function ControlsProbe() {
  const current = useFlow<Phase>();

  renders += 1;

  if (renders > RENDER_LIMIT) {
    throw new Error("The flow kept publishing snapshots.");
  }

  controls = current;

  return null;
}

function run<TResult>(command: () => TResult): TResult {
  let result: TResult | undefined;

  act(() => {
    result = command();
  });

  return result as TResult;
}

function flushFrame(deltaMs = 0): void {
  frameNow += deltaMs;

  const pending = [...frameCallbacks];
  frameCallbacks.clear();

  for (const [, callback] of pending) {
    callback(frameNow);
  }
}

// The first frame after the provider clock starts only sets its time baseline.
function advanceFrame(deltaMs: number): void {
  act(() => {
    flushFrame(deltaMs);
  });
}

beforeEach(() => {
  frameCallbacks.clear();
  frameNow = 0;
  renders = 0;
  globalThis.requestAnimationFrame = (callback) => {
    const id = nextFrameId++;
    frameCallbacks.set(id, callback);

    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    frameCallbacks.delete(id);
  };
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, "requestAnimationFrame");
  Reflect.deleteProperty(globalThis, "cancelAnimationFrame");
});

describe("custom input source recipe", () => {
  function createDial() {
    const listeners = new Set<(step: 1 | -1) => void>();
    const subscribe = vi.fn((listener: (step: 1 | -1) => void) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    });

    return {
      dial: { subscribe, pulse: vi.fn() },
      listeners,
      turn(step: 1 | -1): void {
        act(() => {
          for (const listener of listeners) {
            listener(step);
          }
        });
      }
    };
  }

  it("keeps one subscription and its partial turn through a transition", () => {
    const { dial, turn } = createDial();

    renderFlow(
      <>
        <ControlsProbe />
        <DialInput dial={dial} />
      </>,
      undefined,
      { transition: { duration: 100 } }
    );

    expect(run(() => controls.next())).toBe(true);
    advanceFrame(16);
    turn(1);
    advanceFrame(50);
    turn(1);
    advanceFrame(50);
    expect(controls).toMatchObject({ phase: "work", isTransitioning: false });

    turn(1);
    expect(controls).toMatchObject({ phase: "contact", isTransitioning: true });
    expect(dial.pulse).toHaveBeenCalledTimes(1);
    expect(dial.subscribe).toHaveBeenCalledTimes(1);
  });

  it("treats the boolean result as acceptance rather than completion", () => {
    const { dial, turn } = createDial();

    renderFlow(
      <>
        <ControlsProbe />
        <DialInput dial={dial} />
      </>,
      undefined,
      { transition: { duration: 100 } }
    );

    turn(1);
    turn(1);
    turn(1);
    expect(dial.pulse).toHaveBeenCalledTimes(1);
    expect(controls).toMatchObject({ phase: "work", progress: 0, isTransitioning: true });

    // A full turn during the active transition is rejected and is not queued.
    turn(1);
    turn(1);
    turn(1);
    expect(dial.pulse).toHaveBeenCalledTimes(1);
    advanceFrame(16);
    advanceFrame(100);
    expect(controls).toMatchObject({ phase: "work", isTransitioning: false });
  });

  it("stops acting on the still-mounted flow after the input layer unmounts", () => {
    const { dial, listeners, turn } = createDial();

    renderFlow(
      <>
        <ControlsProbe />
        <DialInput dial={dial} />
      </>
    );
    expect(listeners.size).toBe(1);

    renderFlow(<ControlsProbe />);
    expect(listeners.size).toBe(0);

    turn(1);
    turn(1);
    turn(1);
    expect(controls.phase).toBe("intro");
  });

  it("prevents a cancelable native event only after an accepted request", () => {
    const pressEnd = (options: { cancelable?: boolean; target?: MinimalElement } = {}) => {
      const event = {
        type: "keydown",
        key: "End",
        cancelable: options.cancelable ?? true,
        target: options.target ?? null,
        preventDefault: vi.fn()
      };

      act(() => {
        windowTarget.dispatchEvent(event);
      });

      return event.preventDefault;
    };

    renderFlow(
      <>
        <ControlsProbe />
        <EndKeyInput />
      </>,
      undefined,
      { transition: { duration: 0 } }
    );

    run(() => controls.lock());
    expect(pressEnd()).not.toHaveBeenCalled();
    expect(controls.phase).toBe("intro");

    run(() => controls.unlock());
    expect(pressEnd()).toHaveBeenCalledTimes(1);
    expect(controls.phase).toBe("contact");

    // Already at the target.
    expect(pressEnd()).not.toHaveBeenCalled();

    run(() => controls.goTo("intro"));
    expect(pressEnd({ cancelable: false })).not.toHaveBeenCalled();
    expect(controls.phase).toBe("contact");
    expect(windowTarget.listenerCount("keydown")).toBe(1);

    renderFlow(<ControlsProbe />);
    expect(windowTarget.listenerCount("keydown")).toBe(0);
  });

  it("ignores asynchronous work that settles after unmount", async () => {
    let resolveCue: (phase: Phase) => void = () => undefined;
    const loadCue = () =>
      new Promise<Phase>((resolve) => {
        resolveCue = resolve;
      });

    renderFlow(
      <>
        <ControlsProbe />
        <CueInput loadCue={loadCue} />
      </>
    );
    const resolveLate = resolveCue;

    renderFlow(<ControlsProbe />);
    await act(async () => resolveLate("contact"));
    expect(controls.phase).toBe("intro");

    renderFlow(
      <>
        <ControlsProbe />
        <CueInput loadCue={loadCue} />
      </>
    );
    await act(async () => resolveCue("contact"));
    expect(controls.phase).toBe("contact");
  });
});

describe("declarative lock recipe", () => {
  function Owner({ held }: { held: boolean }) {
    useFlowLockHold(held);

    return null;
  }

  function renderOwners(owners: ReactNode, strict: boolean): void {
    const render = strict ? renderStrictFlow : renderFlow;

    render(
      <>
        <ControlsProbe />
        <FlowLockOwners>{owners}</FlowLockOwners>
      </>
    );
  }

  it("settles and follows the combined condition", () => {
    const renderLock = (isMenuOpen: boolean, areAssetsReady: boolean): void => {
      renderFlow(
        <>
          <ControlsProbe />
          <FlowLock blocked={isMenuOpen || !areAssetsReady} />
        </>
      );
    };

    renderLock(true, false);
    expect(controls.isLocked).toBe(true);
    expect(run(() => controls.next())).toBe(false);

    renderLock(true, true);
    expect(controls.isLocked).toBe(true);

    renderLock(false, true);
    expect(controls.isLocked).toBe(false);
    expect(run(() => controls.next())).toBe(true);
    expect(renders).toBeLessThan(RENDER_LIMIT);
  });

  it("does not count separate lock calls, which is why one controller is needed", () => {
    renderFlow(<ControlsProbe />);

    run(() => controls.lock());
    run(() => controls.lock());
    run(() => controls.unlock());

    expect(controls.isLocked).toBe(false);
  });

  it.each([
    ["ordinary", false],
    ["Strict Mode", true]
  ] as const)("stays locked until the last owner releases in %s rendering", (_mode, strict) => {
    renderOwners([<Owner key="menu" held />, <Owner key="video" held />], strict);
    expect(controls.isLocked).toBe(true);

    renderOwners([<Owner key="menu" held={false} />, <Owner key="video" held />], strict);
    expect(controls.isLocked).toBe(true);

    // Handing the lock over within one commit leaves no unlocked gap.
    renderOwners([<Owner key="menu" held />, <Owner key="video" held={false} />], strict);
    expect(controls.isLocked).toBe(true);

    // An owner that unmounts while holding releases its own hold only.
    renderOwners([<Owner key="video" held={false} />], strict);
    expect(controls.isLocked).toBe(false);
  });

  it("does not pause a transition that is already running", () => {
    const renderLock = (blocked: boolean): void => {
      renderFlow(
        <>
          <ControlsProbe />
          <FlowLock blocked={blocked} />
        </>,
        undefined,
        { transition: { duration: 100 } }
      );
    };

    renderLock(false);
    run(() => controls.next());
    advanceFrame(16);
    renderLock(true);
    advanceFrame(50);
    expect(controls).toMatchObject({ progress: 0.5, isLocked: true, isTransitioning: true });
    advanceFrame(50);
    expect(controls).toMatchObject({ phase: "work", isLocked: true, isTransitioning: false });
    expect(run(() => controls.next())).toBe(false);
  });
});

describe("lifecycle observation recipe", () => {
  function observe(transition: Transition, strict = false): string[] {
    const log: string[] = [];
    const children = (
      <>
        <ControlsProbe />
        <FlowObserver
          onTarget={(phase) => log.push(`target ${phase}`)}
          onArrive={(phase) => log.push(`arrive ${phase}`)}
          onCooldownEnd={() => log.push("cooldown end")}
        />
      </>
    );

    if (strict) {
      renderStrictFlow(children, transition);
    } else {
      renderFlow(children, undefined, { transition });
    }

    return log;
  }

  it("observes the initial state, and nothing for a rejected request", () => {
    const log = observe({ duration: 100 });

    expect(log).toEqual(["target intro"]);
    expect(run(() => controls.prev())).toBe(false);
    expect(run(() => controls.goTo("intro"))).toBe(false);
    run(() => controls.lock());
    expect(run(() => controls.next())).toBe(false);
    expect(log).toEqual(["target intro"]);
  });

  it("does not report an arrival for the initial phase in Strict Mode", () => {
    const log = observe({ duration: 0 }, true);

    expect(log).toEqual(["target intro", "target intro"]);
    run(() => controls.next());
    expect(log.slice(2)).toEqual(["target work", "arrive work"]);
  });

  it("separates acceptance, arrival, and cooldown expiry for a positive duration", () => {
    // This easing reports progress 1 from the first half of the transition on.
    const log = observe({ duration: 100, cooldown: 50, easing: (value) => (value < 0.5 ? 0 : 1) });

    expect(run(() => controls.next())).toBe(true);
    expect(log.splice(0)).toEqual(["target intro", "target work"]);

    advanceFrame(16);
    advanceFrame(60);
    expect(controls).toMatchObject({ progress: 1, isTransitioning: true });
    expect(log).toEqual([]);

    advanceFrame(40);
    expect(log.splice(0)).toEqual(["arrive work"]);
    expect(controls.isCoolingDown).toBe(true);

    advanceFrame(50);
    expect(log).toEqual(["cooldown end"]);
  });

  it("observes a zero-duration arrival and its cooldown without an active transition", () => {
    const log = observe({ duration: 0, cooldown: 50 });

    expect(run(() => controls.next())).toBe(true);
    expect(log.splice(0)).toEqual(["target intro", "target work", "arrive work"]);
    expect(controls).toMatchObject({ isTransitioning: false, isCoolingDown: true });

    advanceFrame(16);
    advanceFrame(50);
    expect(log).toEqual(["cooldown end"]);
  });

  it("can miss a cooldown that one long frame consumes together with the transition", () => {
    const log = observe({ duration: 100, cooldown: 50 });

    run(() => controls.next());
    advanceFrame(16);
    advanceFrame(500);

    expect(controls).toMatchObject({ isTransitioning: false, isCoolingDown: false });
    expect(log).toEqual(["target intro", "target work", "arrive work"]);
  });

  it("coalesces synchronous zero-duration requests that each returned true", () => {
    const log = observe({ duration: 0 });

    expect(run(() => [controls.next(), controls.next()])).toEqual([true, true]);
    expect(log.splice(0)).toEqual(["target intro", "target contact", "arrive contact"]);

    // A round trip within one batch commits no visible change at all.
    expect(run(() => [controls.prev(), controls.next()])).toEqual([true, true]);
    expect(log).toEqual([]);
  });

  it("can miss an arrival when a new request is accepted before React commits it", () => {
    const log = observe({ duration: 100 });

    run(() => controls.next());
    advanceFrame(16);
    run(() => {
      flushFrame(100);
      expect(controls.next()).toBe(true);
    });

    expect(log).toEqual(["target intro", "target work", "target contact"]);
  });
});

// These tests use the real R3F reconciler and frame loop with a stand-in for WebGL.
// FlowProvider sits inside the R3F root here to isolate demand scheduling: some R3F
// versions, 9.6.1 included, also render a demand scene whenever <Canvas> itself
// re-renders, which would hide a missing invalidate() call.
describe("demand rendering recipe", () => {
  type Sample = Pick<FlowFrameState<Phase>, "phase" | "progress" | "isTransitioning">;

  let scene: ReturnType<typeof createR3FRoot> | undefined;
  let samples: Sample[] = [];
  let drawCount = 0;

  function SceneProbe() {
    useFlowFrame<Phase>(({ phase, progress, isTransitioning }) => {
      samples.push({ phase, progress, isTransitioning });
    });

    return null;
  }

  // Runs queued frames without advancing time, and fails on a perpetual loop.
  async function settle(): Promise<void> {
    for (let frames = 0; frames < 10; frames += 1) {
      if (frameCallbacks.size === 0) {
        return;
      }

      await act(async () => flushFrame());
    }

    throw new Error("The frame loop did not go idle.");
  }

  async function renderScene(
    transition: Transition,
    invalidator: ReactNode = <FlowInvalidator />
  ): Promise<void> {
    const renderer = {
      render: () => (drawCount += 1),
      setPixelRatio: () => undefined,
      setSize: () => undefined
    };
    const root = createR3FRoot(document.createElement("canvas"));

    scene = root;
    await act(async () => {
      await root.configure({
        frameloop: "demand",
        dpr: 1,
        gl: renderer as never,
        size: { width: 100, height: 100, top: 0, left: 0 }
      });
      root.render(
        <FlowProvider phases={phases} transition={transition}>
          <ControlsProbe />
          {invalidator}
          <SceneProbe />
        </FlowProvider>
      );
    });
    await settle();

    // Every scenario starts from a scene that has really drawn and then gone idle.
    expect(samples.at(-1)).toEqual({ phase: "intro", progress: 0, isTransitioning: false });
    expect(drawCount).toBeGreaterThan(0);
    samples = [];
    drawCount = 0;
  }

  beforeEach(() => {
    samples = [];
    drawCount = 0;
  });

  afterEach(() => {
    act(() => {
      scene?.unmount();
    });
    scene = undefined;
  });

  it("draws the accepted target, intermediate progress, and completion, then goes idle", async () => {
    await renderScene({ duration: 100, cooldown: 50 });

    expect(run(() => controls.next())).toBe(true);
    advanceFrame(16);
    advanceFrame(50);
    advanceFrame(25);
    advanceFrame(25);
    advanceFrame(10);

    // An invalidation draws on the next frame, which samples the then-current state.
    expect(samples[0]).toEqual({ phase: "work", progress: 0, isTransitioning: true });
    expect(samples).toContainEqual({ phase: "work", progress: 0.75, isTransitioning: true });
    expect(samples.at(-1)).toEqual({ phase: "work", progress: 1, isTransitioning: false });

    // The provider clock keeps running for the cooldown, but the scene stays idle.
    const completedDrawCount = drawCount;

    expect(controls.isCoolingDown).toBe(true);
    advanceFrame(20);
    advanceFrame(20);
    expect(controls.isCoolingDown).toBe(false);
    await settle();
    expect(drawCount).toBe(completedDrawCount);
  });

  it("draws each settled target once for zero-duration navigation", async () => {
    await renderScene({ duration: 0 });

    expect(run(() => controls.next())).toBe(true);
    await settle();
    expect(samples).toEqual([{ phase: "work", progress: 1, isTransitioning: false }]);

    // Between two settled phases, phase is the only observed value that changes.
    expect(run(() => controls.next())).toBe(true);
    await settle();
    expect(samples.slice(1)).toEqual([{ phase: "contact", progress: 1, isTransitioning: false }]);
    expect(drawCount).toBe(2);
  });

  it("requests no draw for rejected navigation or lock changes", async () => {
    await renderScene({ duration: 100 });

    expect(run(() => controls.prev())).toBe(false);
    run(() => controls.lock());
    expect(run(() => controls.next())).toBe(false);
    run(() => controls.unlock());
    await settle();

    expect(drawCount).toBe(0);
  });

  it("leaves the scene stale without the invalidator while the flow still completes", async () => {
    await renderScene({ duration: 100 }, null);

    run(() => controls.next());
    advanceFrame(16);
    advanceFrame(50);
    advanceFrame(50);
    await settle();

    expect(controls).toMatchObject({ phase: "work", progress: 1, isTransitioning: false });
    expect(drawCount).toBe(0);
  });
});
