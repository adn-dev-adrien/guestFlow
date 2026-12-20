/**
 * onDemand(load) — a component of the SDK loaded on its first render, so its code stays out of the initial JavaScript
 * (scripts/check-bundle-budget.mjs). Same props as the component `load` resolves to; nothing is drawn while it loads.
 */
import React, { lazy, Suspense } from 'react';

export default function onDemand(load) {
  const Loaded = lazy(load);
  return function OnDemand(props) {
    return <Suspense fallback={null}><Loaded {...props} /></Suspense>;
  };
}
