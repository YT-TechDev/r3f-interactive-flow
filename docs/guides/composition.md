# Composing with your own code

This guide shows how to build application code around the existing API:

1. [Custom input sources](#custom-input-sources)
2. [Locking from one or more owners](#locking-from-one-or-more-owners)
3. [Observing the lifecycle](#observing-the-lifecycle)
4. [Rendering on demand](#rendering-on-demand)

The components below are application code to copy and adapt. The package does not
export them. Flow imports come from the package root, and R3F imports come from
`@react-three/fiber`. The snippets share this setup, and every component is
rendered under one `FlowProvider`:

```tsx
const phases = ["intro", "work", "contact"] as const;
type Phase = (typeof phases)[number];
```

## Version requirement

The input and locking recipes need v2.13.0 or later. The commands `next`, `prev`,
`goTo`, `lock`, and `unlock` keep the same identity while their `FlowProvider`
stays mounted, so you can list them as Effect dependencies.

In v2.12.1 and earlier, every published snapshot creates new commands. An Effect
that depends on `lock` or `unlock` keeps re-running itself, and an input Effect
that depends on `next` re-subscribes on every transition frame and loses its
local state.

In every version, the object returned by `useFlow()` changes with each snapshot.
Destructure the commands you need and depend on those, not on the whole object.
Remounting the provider with a new `key` creates a new machine and new commands.

## Upgrading autoplay to v2.13.0

An Effect that schedules `setTimeout(next, 500)` with only `[next]` advances
once in v2.13.0. To advance repeatedly, start a new timer when the flow is
idle. Include `phase` so that instant transitions also restart the timer.
This pattern works in both v2.12.1 and v2.13.0.

```tsx
import { useEffect } from "react";
import { useFlow } from "r3f-interactive-flow";

function Autoplay() {
  const { phase, isTransitioning, isCoolingDown, isLocked, next } = useFlow();

  useEffect(() => {
    if (isTransitioning || isCoolingDown || isLocked) return;

    const timer = setTimeout(next, 500);
    return () => clearTimeout(timer);
  }, [phase, isTransitioning, isCoolingDown, isLocked, next]);

  return null;
}
```

At the last phase, `next()` returns `false` and autoplay stops. If you use
`setInterval` instead, a stable `next` keeps the interval on its original
schedule, so a tick can fall during a transition or cooldown and be rejected.

## Custom input sources

Use the built-in hooks for wheel, touch, and mapped keys. For any other source,
subscribe in an Effect and call the flow commands. This example navigates after
three steps of a dial in the same direction:

```tsx
import { useEffect } from "react";
import { useFlow } from "r3f-interactive-flow";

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
```

- List every value the Effect uses. `turned` survives transition frames because
  none of the dependencies change. A `dial` object created during render would
  change on every render and reset it, so keep the source stable too.
- Return the cleanup function.
- `true` means the request was accepted, not that the transition has completed.
  A rejected request is not queued.
- `goTo()` throws for an unknown phase. Validate strings that come from outside
  your app before passing them on.

### Preventing a native event

When the source is a cancelable native event, prevent it only after the request
is accepted, so that rejected input keeps its native behavior:

```tsx
import { useEffect } from "react";
import { useFlow } from "r3f-interactive-flow";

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
```

Your app decides which targets keep their native behavior. Extend the `isEditing`
check for custom widgets that handle the same key.

### Stopping asynchronous work

An input source must stop calling flow commands once its component unmounts.
Commands captured from an unmounted provider are not a supported way to control a
flow. Unsubscribe or clear the timer in the cleanup function. If the work cannot
be canceled, ignore its result:

```tsx
import { useEffect } from "react";
import { useFlow } from "r3f-interactive-flow";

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
```

## Locking from one or more owners

`lock()` and `unlock()` set one boolean for the whole provider. Calls are not
counted: after two `lock()` calls, a single `unlock()` unlocks the flow. If two
features call them independently, one can release a lock the other still needs.

Let one component own the lock, and derive it from everything that should block
navigation:

```tsx
import { useEffect } from "react";
import { useFlow } from "r3f-interactive-flow";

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
```

When the reasons live in one place, combine them there:

```tsx
<FlowLock blocked={isMenuOpen || !areAssetsReady} />
```

- Mount one `FlowLock` directly under `FlowProvider` and keep it mounted. Change
  `blocked` instead of mounting and unmounting it.
- Do not call `lock()` or `unlock()` anywhere else. Every reason to lock has to go
  through this component.
- The Effect needs no cleanup that calls `unlock()`. The lock ends with its
  provider, and a new provider always starts unlocked.
- The lock applies when the Effect runs, after React commits the change. A request
  made before that can still be accepted.

### Owners in different components

When the reasons live in separate components, let each one hold the lock through a
small registry that you own. The flow stays locked until the last hold is
released:

```tsx
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";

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
```

Render `FlowLockOwners` once, directly under `FlowProvider`, and call
`useFlowLockHold(isOpen)` in a menu or `useFlowLockHold(isPlaying)` in a video. An
owner that unmounts releases only its own hold.

### Lock or cooldown

| Gate                | Controlled by                                                      | Blocks               | Observable as   |
| ------------------- | ------------------------------------------------------------------ | -------------------- | --------------- |
| Provider lock       | `lock()` and `unlock()`                                            | All new navigation   | `isLocked`      |
| Provider cooldown   | `transition.cooldown`, after each completed transition             | All new navigation   | `isCoolingDown` |
| Hook-local cooldown | One input hook's `cooldown`, after that hook's accepted navigation | Only that input hook | Not exposed     |

None of them pauses a transition that is already running. A lock does not pause
the provider cooldown either.

## Observing the lifecycle

For UI side effects, observe `phase`, `isTransitioning`, and `isCoolingDown` with
Effects:

```tsx
import { useEffect, useRef } from "react";
import { useFlow } from "r3f-interactive-flow";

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
```

Pass stable callbacks, for example module-level functions. A new `onTarget`
function runs its Effect again.

| What happens                     | Committed change                                                                      | Callback               |
| -------------------------------- | ------------------------------------------------------------------------------------- | ---------------------- |
| Mount                            | Initial state                                                                         | `onTarget`             |
| Request rejected                 | None of the observed values                                                           | None                   |
| Request accepted, `duration` > 0 | `phase` is the target, `isTransitioning` becomes `true`                               | `onTarget`             |
| That transition completes        | `isTransitioning` becomes `false`, `isCoolingDown` becomes `true` if configured       | `onArrive`             |
| Request accepted, `duration: 0`  | `phase` is the target, `isTransitioning` stays `false`, cooldown starts if configured | `onTarget`, `onArrive` |
| Provider cooldown expires        | `isCoolingDown` becomes `false`                                                       | `onCooldownEnd`        |

Development Strict Mode replays the mount Effect, so `onTarget` runs twice for the
initial phase. Without a provider cooldown there is no cooldown to end. Use
`!isTransitioning && !isCoolingDown && !isLocked` when you need to know whether the
flow currently accepts requests.

Do not treat `progress === 1` as completion. A custom easing function can return
`1` before the transition ends.

### What observation can miss

These Effects see committed React state, not a list of events. React can combine
several updates into one commit:

- Two `duration: 0` requests without cooldown in one event handler can both return
  `true`, while the Effects see only the last phase. A round trip back to the same
  phase commits no change at all.
- If a new request is accepted before React commits a completed transition, the
  first arrival is never observed.
- One long frame can finish a transition and its cooldown together, so
  `isCoolingDown` may never be seen as `true`.

When every accepted request matters, record it where you make the request:

```tsx
if (next()) {
  recordAcceptedRequest();
}
```

The package has no lifecycle event stream, rejection reason, or source and target
metadata. To track the previous phase, see
[Core concepts](./core-concepts.md#application-owned-previous-phase-tracking).

## Rendering on demand

With `frameloop="demand"`, R3F draws a frame only when something invalidates the
scene. The provider clock does not depend on drawing, so the flow keeps advancing
either way. `useFlowFrame` reads the current flow state when R3F draws. It does not
advance the flow, and it does not request a frame.

Without an invalidation, a transition can complete while the Canvas still shows the
previous state. Add one Canvas-bound component that requests a frame when the flow
changes:

```tsx
import { Canvas, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import type * as THREE from "three";
import { useFlow, useFlowFrame } from "r3f-interactive-flow";

function FlowInvalidator() {
  const { phase, progress, isTransitioning } = useFlow<Phase>();
  const invalidate = useThree((state) => state.invalidate);

  useEffect(() => {
    invalidate();
  }, [invalidate, isTransitioning, phase, progress]);

  return null;
}

function FlowMesh() {
  const meshRef = useRef<THREE.Mesh | null>(null);

  useFlowFrame<Phase>(({ phaseIndex, progress }) => {
    if (!meshRef.current) {
      return;
    }

    meshRef.current.position.x = phaseIndex;
    meshRef.current.rotation.y = progress * Math.PI;
  });

  return (
    <mesh ref={meshRef}>
      <boxGeometry />
      <meshBasicMaterial />
    </mesh>
  );
}

function Scene() {
  return (
    <Canvas frameloop="demand">
      <FlowInvalidator />
      <FlowMesh />
    </Canvas>
  );
}
```

- Those three dependencies cover everything `useFlowFrame` reports about the flow.
  A zero-duration navigation changes `phase`, so it is drawn too.
- Each change requests one frame. The bridge requests nothing while the flow is
  idle, locked, or cooling down.
- The bridge adds no second clock and copies no scene values into React state.
  Keep moving objects through refs in `useFlowFrame`.
- Keep `FlowInvalidator` inside `<Canvas>`, because it calls `useThree`.

Two things differ from the default frame loop:

- `delta` is the time since the last drawn frame, so the first frame after an idle
  period can report a very large value. Drive demand-rendered motion from
  `progress`, or clamp `delta`.
- Motion that continues after the transition needs its own frames. Call
  `invalidate()` from the frame callback until that motion settles. Motion that
  never settles belongs in the default `frameloop="always"`.

Some R3F versions also draw a demand scene whenever `<Canvas>` itself re-renders.
In 9.6.1 this happens on every published flow snapshot, so a scene can appear to
work without the bridge. In 8.18.0 and 9.8.2 the same scene stays stale. Keep the
bridge instead of relying on that side effect.

## What has been verified

The recipes are covered by
[`composition-recipes.test.tsx`](../../packages/r3f-interactive-flow/src/composition-recipes.test.tsx),
which runs in Node with a minimal DOM, the real R3F frame loop, and a stand-in
renderer. The demand-rendering behavior was also checked once in headless Chromium
with software WebGL, using R3F 8.18.0, 9.6.1, and 9.8.2. Other browsers, physical
devices, background tabs, and WebXR sessions were not checked.
