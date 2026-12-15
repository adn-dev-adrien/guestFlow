// Test host of the « Plan comptable » tab (specs/accounting/finance-channels-and-stays.md rules 18-19): the tab reports the props of the
// page bar through `onBar`; Comptabilité owns that bar, so a test that renders the tab alone gives it one here. Not a test file.
import React, { useState } from 'react';
import PageActionBar from '../../../components/PageActionBar';
import PlatformAccountsPage from '../PlatformAccountsPage';

export default function PlanTabHost() {
  const [bar, setBar] = useState(null);
  const { dirty, ...props } = bar || {};
  return (
    <>
      <PageActionBar title="Comptabilité" {...props} />
      <PlatformAccountsPage onBar={setBar} />
    </>
  );
}
