import { CREATORS_TABS } from "../lib/sections.ts";
import { Tabs } from "./Growth.tsx";

export function Creators({ tab }: { tab: string }) {
  return (
    <>
      <div className="page-head"><h1>Creators</h1></div>
      <Tabs label="Creators" base="/creators" current={tab} tabs={CREATORS_TABS} />
    </>
  );
}
