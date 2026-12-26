# Integration contract

This page is a compact reference for application developers and coding agents that
build on `r3f-interactive-flow`. It states what you can rely on, what your
application has to do itself, and what the package does not provide. The linked
guides explain the reasons and contain complete examples.

## Versions

This page describes v2.13.0, which was unreleased when it was written. The latest
published version was v2.12.1, and it behaves the same except for two points:

| Behavior                                                      | v2.12.1                                                                 | v2.13.0                                                       |
| ------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------- |
| `next`, `prev`, `goTo`, `lock`, and `unlock` from `useFlow()` | New functions with every state update, including every transition frame | The same functions while their `FlowProvider` is mounted      |
| Calling one of them during or after the provider's unmount    | Can restart the provider clock until the flow settles                   | Starts no clock and updates no React state. Still unsupported |

Check the installed version before you rely on the v2.13.0 column.

## Choosing an API

| You want to                                                      | Use                                                                                                   |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Show the phase in the DOM, or navigate from a button             | `useFlow`                                                                                             |
| Show transition progress in the DOM                              | `useFlowProgress`                                                                                     |
| Update Three.js objects from the flow                            | `useFlowFrame`                                                                                        |
| Go to the next or previous phase by wheel, swipe, or key         | `useWheelInput`, `useTouchInput`, `useKeyboardInput`                                                  |
| Navigate from another source, or jump to a phase from an input   | Your own subscription that calls `useFlow` commands ([recipe](./composition.md#custom-input-sources)) |
| Block navigation while something is open or loading              | `lock` and `unlock` from one owner ([recipe](./composition.md#locking-from-one-or-more-owners))       |
| Run a side effect when the phase or the transition state changes | Effects on `useFlow` state ([recipe](./composition.md#observing-the-lifecycle))                       |
| Anything else                                                    | Application code. See [Not provided](#not-provided)                                                   |

## Public surface

Import from the package root, `"r3f-interactive-flow"`. It is the only path the
package exports. There are seven runtime exports:

| Export                                                                                                  | Where it belongs                                      |
| ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `FlowProvider`                                                                                          | Above the DOM UI and the `<Canvas>` that share a flow |
| `useFlow<Phase>()`, `useFlowProgress()`                                                                 | React components under the provider                   |
| `useWheelInput<Phase>(options?)`, `useTouchInput<Phase>(options?)`, `useKeyboardInput<Phase>(options?)` | Under the provider, outside `<Canvas>` by default     |
| `useFlowFrame<Phase>(callback)`                                                                         | Inside `<Canvas>`, under the provider                 |

There are eight named type exports: `FlowFrameCallback`, `FlowFrameState`,
`FlowInputTarget`, `FlowTransitionBaseOptions`, `FlowTransitionOptions`,
`UseKeyboardInputOptions`, `UseTouchInputOptions`, and `UseWheelInputOptions`.

Other type names in the declaration file, such as `FlowProviderProps`,
`FlowControls`, `FlowDirection`, and `EasingFunction`, are not exported. If you
need one of those shapes, derive it from an export:

```ts
import type { ComponentProps } from "react";
import type {
  FlowFrameState,
  FlowProvider,
  FlowTransitionBaseOptions,
  useFlow
} from "r3f-interactive-flow";

type Phase = "intro" | "work" | "contact";

type ProviderProps = ComponentProps<typeof FlowProvider<Phase>>;
type Flow = ReturnType<typeof useFlow<Phase>>;
type Direction = FlowFrameState<Phase>["direction"];
type Easing = NonNullable<FlowTransitionBaseOptions["easing"]>;
```

### Provider props

| Prop                                           | Rule                                                                                                                       |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `phases`                                       | Required. A non-empty list of unique strings. `next` and `prev` follow its order                                           |
| `initialPhase`                                 | One of `phases`. Defaults to the first                                                                                     |
| `transition`                                   | `duration` (default `1000`), `cooldown` (default `0`), `easing` (default linear), and `byPhase` overrides. Times are in ms |
| `transitionDurationMs`, `cooldownMs`, `easing` | Legacy form of the same options. A value in `transition` wins                                                              |

Invalid values throw when the provider mounts. Times must be finite and not
negative.

The provider reads these props once, when it mounts. Changing them later has no
effect. To apply a new configuration, change the provider's React `key`, which also
resets the flow.

### Flow state

| Field                 | Meaning                                                                            |
| --------------------- | ---------------------------------------------------------------------------------- |
| `phase`, `phaseIndex` | The current phase. During a transition this is already the target                  |
| `isTransitioning`     | `true` from an accepted request until the transition completes                     |
| `progress`            | Eased value from `0` to `1`. It is `0` until the first transition and rests at `1` |
| `direction`           | `"next"` or `"prev"` during a transition, otherwise `"none"`                       |
| `isCoolingDown`       | `true` while the provider cooldown runs                                            |
| `isLocked`            | `true` while the provider is locked                                                |

`useFlow()` returns all of these and the five commands. `useFlowFrame` passes its
callback the first five fields, without `isCoolingDown` and `isLocked`, and R3F's
`delta` in seconds.

## Ownership and placement

- One `FlowProvider` owns one flow and its only clock. A second provider is a
  separate flow. Hooks throw when they have no provider above them.
- The clock runs without a `<Canvas>`. `useFlowFrame` reads the flow. It does not
  advance it.
- A component that calls `useFlow` or `useFlowProgress` re-renders on every
  transition frame. Use them for DOM UI. For scene motion, change refs or Three.js
  objects in `useFlowFrame`, and do not copy frame values into React state.
- Input hooks listen on `window` unless you pass `target`. A ref target is read when
  the listener is attached. Later changes to `ref.current` are not tracked.
- Your application owns the rendered controls, focus, accessibility, motion
  preferences, camera, and scene state. Input hooks add to visible controls and do
  not replace them.

See [React Three Fiber usage](./r3f-usage.md), [Input handling](./input-handling.md),
and [Accessible interaction and reduced motion](./accessibility-and-reduced-motion.md).

## Navigation

- `next()`, `prev()`, and `goTo(phase)` return `true` when the request is accepted.
  `true` does not mean that the transition has completed.
- They return `false`, change nothing, and queue nothing when the flow is locked,
  transitioning, or cooling down, when `goTo` targets the current phase, and when
  `next` or `prev` would leave the list.
- `goTo()` throws for a phase that is not in `phases`, even while the flow is locked.
  Validate strings that come from outside your application.
- TypeScript does not compare the `Phase` type argument with the provider's
  `phases`. Without the argument, `goTo` accepts any string.
- `goTo()` runs one transition to the target and visits no phase in between.
- Timing comes from the phase you leave. Each field is resolved separately:
  `transition.byPhase[source]`, then `transition`, then the legacy prop, then the
  default.
- With `duration: 0`, an accepted request completes inside the call.
  `isTransitioning` never becomes `true`, and a provider cooldown starts at once.
- With a positive duration, a transition is complete when `isTransitioning` changes
  back to `false`. A custom easing function can return `1` earlier, so do not test
  `progress === 1`.
- React state is a sample of the flow and not a list of events. React can combine
  updates, so an Effect can miss a short state. When every accepted request matters,
  act on the returned boolean.

See [Core concepts](./core-concepts.md#navigation-rejection-and-errors) and
[What observation can miss](./composition.md#what-observation-can-miss).

## Locks, cooldowns, and native events

- **Lock:** one boolean per provider. Calls are not counted, so one `unlock()`
  releases any number of `lock()` calls. It blocks new requests, but pauses neither
  a running transition nor a cooldown.
- **Provider cooldown** (`transition.cooldown`): starts when a transition completes
  and blocks every request. `isCoolingDown` reports it.
- **Input hook cooldown** (`cooldown` on one hook): starts when that hook's request is
  accepted and limits only that hook. No field reports it.
- **`preventDefault`** (an input hook option, `true` by default) applies to the native
  event only after the hook's request is accepted. It does not affect acceptance. A
  rejected input keeps its native behavior, and a non-cancelable event cannot be
  prevented.

See [Lock or cooldown](./composition.md#lock-or-cooldown) and
[`preventDefault` follows accepted navigation](./input-handling.md#preventdefault-follows-accepted-navigation).

## Effects, cleanup, and demand rendering

- With v2.13.0, destructure the commands an Effect calls and list them with its other
  dependencies. Do not list the whole `useFlow()` result, because it changes with
  every state update.
- With v2.12.1, call commands from event handlers. Listing a command as a dependency
  re-runs the Effect with every state update. If an Effect has to call one, keep the
  latest `useFlow()` result in a ref and call it through the ref.
- Let one mounted component call `lock()` and `unlock()`, and combine every reason to
  lock there.
- Unsubscribe input sources and clear timers in the Effect cleanup, and ignore
  asynchronous results that arrive later. Commands from an unmounted provider do not
  control a flow, whatever they return.
- With `<Canvas frameloop="demand">`, call R3F's `invalidate()` when the flow changes.
  `useFlowFrame` does not request frames.

[Composing with your own code](./composition.md) has tested recipes for these cases. Its
input and locking recipes need v2.13.0.

## Not provided

Do not write code that expects any of these, and do not look for them in internal
paths:

- a controlled `phase` prop, or callbacks such as `onPhaseChange` on `FlowProvider`
- source, target, or previous phase fields, a rejection reason, or the remaining
  cooldown time
- `canNext`-style checks, navigation guards, or a request queue
- per-request or destination-specific duration, cooldown, or easing. `byPhase`
  uses the phase you leave
- a way to cancel, pause, or seek a transition
- a `lockDuringTransition` option. A running transition already rejects requests
- animation timelines, camera presets, visual effects, or a gesture system
- router integration or Server Component support
- rendered controls, focus management, or reduced-motion detection

Do not add hidden phases just to vary timing. `next()` and `prev()` can reach
every phase in the list, including through keyboard input. If only the visual
timing needs to vary, handle it in your scene code. This does not change the
provider's transition duration or cooldown.

Most of these are application code. For example, you can
[track the previous phase](./core-concepts.md#application-owned-previous-phase-tracking)
or [choose timing for reduced motion](./accessibility-and-reduced-motion.md#reduced-motion-recipe)
with the existing API. An integration needs no packages beyond the peer dependencies.

## Supported environments

- **Peer ranges:** `react` and `react-dom` `>=18.0.0 <20.0.0`, `@react-three/fiber`
  `>=8.0.0 <10.0.0`, and `three` `>=0.150.0 <1.0.0`. These are the versions you may
  install, not a list of tested combinations.
- **Checked peer sets:** React 18.3.1 with R3F 8.18.0 and Three.js 0.150.1, and React
  19.2.7 with R3F 9.6.1 and Three.js 0.185.1. The check covers package imports and
  types, not rendering.
- **Client only:** in the Next.js App Router, render the provider and call the hooks
  from files that start with `"use client"`. See [Next.js usage](./nextjs-usage.md).
- **Browsers and frameworks:** the evidence is limited to specific setups and is not a
  general guarantee. See the
  [compatibility policy](../../packages/r3f-interactive-flow/README.md#consumer-and-compatibility-policy).
