"use client";
import type { Capability, ModelListDto, ModelSummaryDto, ProviderDto } from "@routedock/contracts";
import { CAPABILITY_LABELS } from "@routedock/contracts";
import { useInfiniteQuery } from "@tanstack/react-query";
import { ListFilter, Search } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { CapabilityIcons, FavoriteButton, LifecycleBadge, Price, Sourced, StatusIcon } from "@/components/domain";
import { Button } from "@/components/ui/button";
import { Checkbox, CheckRow, Input, Segmented, Select } from "@/components/ui/form";
import { Badge, Empty, Notice, Page, Problem, Rows } from "@/components/ui/misc";
import { Sheet } from "@/components/ui/overlay";
import type { ApiFail } from "@/lib/api";
import { api, useApi } from "@/lib/api";
import { count, day, plural, tokens } from "@/lib/format";
import { useUrl, useUrlText } from "@/lib/hooks";
import { useCompare } from "@/lib/store";

const FILTER_KEYS = ["provider", "capability", "price", "maxInputPrice", "maxOutputPrice", "minContext", "favorites", "connected", "includeUnknown", "includeInactive", "family"];
const CAPS: Capability[] = ["tools", "coding", "reasoning", "vision", "structured_output", "streaming", "image_generation", "audio_input", "audio_output", "open_weights"];
const CONTEXTS = [["32000", "32K"], ["128000", "128K"], ["200000", "200K"], ["1000000", "1M"]] as const;

function PriceInput({ name, label }: { name: string; label: string }) {
  const [value, setValue] = useUrlText(name, 400, (v) => v === "" || Number(v) >= 0);
  return <label className="flex items-center justify-between gap-3 py-1"><span>{label}</span><span className="relative"><span aria-hidden className="absolute left-2.5 top-1.5 text-ink-2">$</span><Input type="number" min="0" step="any" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} className="h-8 w-24 pl-6 text-base!" /></span></label>;
}

function Filters({ facets }: { facets: ModelListDto["facets"] | undefined }) {
  const { get, set } = useUrl();
  const providers = useApi<ProviderDto[]>("/api/providers");
  const listOf = (k: string) => get(k).split(",").filter(Boolean);
  const toggle = (k: string, v: string, on: boolean) => {
    const now = (new URLSearchParams(window.location.search).get(k) ?? "").split(",").filter((x) => x && x !== v);
    set({ [k]: (on ? [...now, v] : now).join(",") });
  };
  const flag = (k: string) => get(k) === "true";
  const active = FILTER_KEYS.some((k) => get(k));
  const block = "border-t py-4 first:border-t-0 first:pt-0";
  return (
    <div className="text-sm">
      <fieldset className={block}><legend className="float-left mb-1.5 w-full font-semibold">Show</legend><div className="clear-both">
        <CheckRow label="Usable with my accounts" checked={flag("connected")} onChange={(v) => set({ connected: v ? "true" : null })} /><CheckRow label="My favourites" checked={flag("favorites")} onChange={(v) => set({ favorites: v ? "true" : null })} /></div></fieldset>
      <fieldset className={block}><legend className="float-left mb-1.5 w-full font-semibold">Price</legend><div className="clear-both space-y-2">
        <Segmented label="Price" value={get("price") || "any"} onChange={(v) => set({ price: v === "any" ? null : v })} options={[{ value: "any", label: "Any" }, { value: "free", label: "Free" }, { value: "paid", label: "Paid" }, { value: "local", label: "Local" }]} />
        <div><p className="text-ink-2">Maximum, per 1M tokens</p><PriceInput name="maxInputPrice" label="Input" /><PriceInput name="maxOutputPrice" label="Output" /></div></div></fieldset>
      <fieldset className={block}><legend className="float-left mb-1.5 w-full font-semibold">Minimum context</legend><div className="clear-both"><Segmented compact label="Minimum context" value={get("minContext") || "any"} onChange={(v) => set({ minContext: v === "any" ? null : v })} options={[{ value: "any", label: "Any" }, ...CONTEXTS.map(([value, label]) => ({ value: value as string, label }))]} /></div></fieldset>
      <fieldset className={block}><legend className="float-left mb-1.5 w-full font-semibold">Capabilities</legend><div className="clear-both">{CAPS.map((c) => <CheckRow key={c} label={CAPABILITY_LABELS[c]} note={facets ? count(facets.capability[c] ?? 0) : ""} checked={listOf("capability").includes(c)} onChange={(v) => toggle("capability", c, v)} />)}</div></fieldset>
      <fieldset className={block}><legend className="float-left mb-1.5 w-full font-semibold">Provider</legend><div className="clear-both">{providers.data?.map((p) => <CheckRow key={p.id} label={p.name} note={facets ? count(facets.provider[p.id] ?? 0) : ""} checked={listOf("provider").includes(p.id)} onChange={(v) => toggle("provider", p.id, v)} />)}</div></fieldset>
      <fieldset className={block}><legend className="float-left mb-1.5 w-full font-semibold">Also include</legend><div className="clear-both">
        <CheckRow label="Models with missing data" checked={flag("includeUnknown")} onChange={(v) => set({ includeUnknown: v ? "true" : null })} /><CheckRow label="Retired models" checked={flag("includeInactive")} onChange={(v) => set({ includeInactive: v ? "true" : null })} /></div></fieldset>
      {active && <Button size="sm" className="w-full" onClick={() => set(Object.fromEntries(FILTER_KEYS.map((k) => [k, null])))}>Clear all filters</Button>}
    </div>
  );
}

const th = "whitespace-nowrap border-b px-2.5 py-2 text-left text-sm font-medium text-ink-2";
const td = "border-b px-2.5 py-2 align-middle";
function Row({ m, showMatch }: { m: ModelSummaryDto; showMatch: number }) {
  const compare = useCompare();
  return (
    <tr className="hover:bg-hover/60">
      <td className={`${td} pl-3`}><Checkbox aria-label={`Compare ${m.name}`} checked={compare.has(m.id)} onCheckedChange={() => compare.toggle(m)} /></td>
      <td className={`${td} px-0!`}><FavoriteButton m={m} /></td>
      <td className={`${td} max-w-64`}>
        <div className="flex items-center gap-2"><Link href={`/models/${m.id}`} className="truncate font-medium hover:text-accent">{m.name}</Link><LifecycleBadge m={m} />{showMatch > 0 && <Badge tone={m.matchCount === showMatch ? "ok" : "plain"}>{m.matchCount} of {showMatch}</Badge>}</div>
        <p className="truncate font-mono text-xs text-ink-2">{m.modelId}</p>
      </td>
      <td className={`${td} whitespace-nowrap`}><span className="inline-flex items-center gap-2"><StatusIcon status={m.availability} />{m.provider.name}</span></td>
      <td className={`${td} text-right`}>{m.contextWindow === null ? <span className="text-ink-2">Unknown</span> : <Sourced p={m.provenance["contextWindow"]} label="Context">{tokens(m.contextWindow)}</Sourced>}</td>
      <td className={`${td} text-right`}><Price m={m} which="inputPrice" /></td><td className={`${td} text-right`}><Price m={m} which="outputPrice" /></td>
      <td className={`${td} [&_ul]:flex-nowrap`}><CapabilityIcons m={m} /></td><td className={`${td} whitespace-nowrap text-ink-2 max-2xl:hidden`}>{day(m.releasedAt) ?? "Unknown"}</td>
    </tr>
  );
}
function Item({ m }: { m: ModelSummaryDto }) {
  const compare = useCompare();
  return (
    <li className="border-b py-3 last:border-b-0">
      <div className="flex items-start gap-2"><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-x-2"><Link href={`/models/${m.id}`} className="font-medium">{m.name}</Link><LifecycleBadge m={m} /></div><p className="flex items-center gap-1.5 text-sm text-ink-2"><StatusIcon status={m.availability} />{m.provider.name}</p></div><FavoriteButton m={m} /></div>
      <dl className="mt-2 grid grid-cols-3 gap-2"><div><dt className="text-sm text-ink-2">Context</dt><dd>{tokens(m.contextWindow) ?? "Unknown"}</dd></div><div><dt className="text-sm text-ink-2">Input / 1M</dt><dd><Price m={m} which="inputPrice" /></dd></div><div><dt className="text-sm text-ink-2">Output / 1M</dt><dd><Price m={m} which="outputPrice" /></dd></div></dl>
      <div className="mt-2.5 flex items-center justify-between gap-3"><CapabilityIcons m={m} /><Button size="sm" aria-pressed={compare.has(m.id)} onClick={() => compare.toggle(m)}>{compare.has(m.id) ? "Selected" : "Compare"}</Button></div>
    </li>
  );
}

export function ModelsView() {
  const { params, get, set } = useUrl();
  const [text, setText] = useUrlText("q", 250), [sheet, setSheet] = useState(false), urlText = get("q");
  const query = params.toString();
  const list = useInfiniteQuery<ModelListDto, ApiFail>({
    queryKey: ["/api/models", "list", query], initialPageParam: 0, placeholderData: (p) => p,
    queryFn: ({ pageParam, signal }) => api<ModelListDto>("GET", `/api/models?${query}&limit=50&cursor=${pageParam}`, undefined, signal), getNextPageParam: (p) => p.nextCursor,
  });
  const first = list.data?.pages[0], items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const sort = get("sort") || "popular", wanted = sort === "match" ? get("capability").split(",").filter(Boolean).length : 0;
  const active = FILTER_KEYS.filter((k) => get(k)).length;
  const clear = () => { setText(""); set(Object.fromEntries([...FILTER_KEYS, "q"].map((k) => [k, null]))); };
  const sorts = [
    { value: "popular", label: "Most popular" }, { value: "price", label: "Lowest cost" }, { value: "context", label: "Largest context" }, { value: "updated", label: "Recently released" }, { value: "match", label: "Best capability match" }, { value: "name", label: "Name" },
  ];
  return (
    <Page wide title="Models" description={first ? `${plural(first.total, "model")} ${active || urlText ? "match" : "in the catalog"}. Hover over a value, or tap it, to see where it comes from.` : "Loading the catalog"}>
      <div className="flex gap-7">
        <aside aria-label="Filters" className="hidden w-56 shrink-0 lg:block"><Filters facets={first?.facets} /></aside>
        <div className="min-w-0 flex-1">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div className="relative min-w-52 flex-1"><Search aria-hidden className="absolute left-3 top-2.5 size-4 text-ink-2" /><Input type="search" aria-label="Search models" placeholder="Search by name, provider, family or capability" value={text} onChange={(e) => setText(e.target.value)} className="pl-9" /></div>
            <Button className="lg:hidden" onClick={() => setSheet(true)}><ListFilter />Filters{active > 0 && ` (${active})`}</Button>
            <Select aria-label="Sort by" value={sort} onChange={(v) => set({ sort: v === "popular" ? null : v })} options={sorts} className="w-52 max-sm:flex-1" />
          </div>
          {sort === "popular" && first && <p className="mb-3 text-sm text-ink-2">{{ openrouter: "Popularity is OpenRouter's public ranking. Models that OpenRouter does not list come last.", instance: "Popularity is based on requests through this RouteDock.", none: "No popularity data is available, so models are sorted by name." }[first.popularitySource]}</p>}
          {sort === "price" && <p className="mb-3 text-sm text-ink-2">Compares three input tokens to one output token. Models without a known price come last.</p>}
          {sort === "match" && !wanted && <div className="mb-3"><Notice>Choose capabilities in the filters. Models that have the most of them come first.</Notice></div>}
          {!!first?.hiddenUnknown && <div className="mb-3"><Notice action={<Button size="sm" onClick={() => set({ includeUnknown: "true" })}>Include them</Button>}>{plural(first.hiddenUnknown, "model is", "models are")} hidden because {first.hiddenUnknown === 1 ? "its" : "their"} data for these filters is unknown.</Notice></div>}
          {list.error?.code === "invalid_input" ? <Empty title="This address has a filter that does not work" action={<Button onClick={clear}>Clear search and filters</Button>}>It may come from an old or shortened link.</Empty> : list.error ? <Problem error={list.error} retry={() => void list.refetch()} /> : !first ? <Rows n={10} /> : !items.length ? (
            active || urlText ? <Empty title="No model matches" action={<Button onClick={clear}>Clear search and filters</Button>}>Loosen a filter, or include models with missing data.</Empty>
              : <Empty title="The catalog is still empty">RouteDock reads public model lists when it starts. This takes about a minute and needs an internet connection. An administrator can follow it under Settings.</Empty>
          ) : (
            <div className={list.isPlaceholderData ? "opacity-60 transition-opacity" : ""}>
              <div className="hidden overflow-x-auto rounded-lg border md:block">
                <table className="w-full border-separate border-spacing-0 [&_tbody_tr:last-child_td]:border-b-0">
                  <caption className="sr-only">Models, sorted by {sorts.find((s) => s.value === sort)?.label.toLowerCase()}. Prices are US dollars per million tokens.</caption>
                  <thead><tr><th className={`${th} pl-3`}><span className="sr-only">Compare</span></th><th className={`${th} px-0!`}><span className="sr-only">Favourite</span></th><th className={th}>Model</th><th className={th}>Provider</th><th className={`${th} text-right`}>Context</th><th className={`${th} text-right`}>Input / 1M</th><th className={`${th} text-right`}>Output / 1M</th><th className={th}>Capabilities</th><th className={`${th} max-2xl:hidden`}>Released</th></tr></thead>
                  <tbody>{items.map((m) => <Row key={m.id} m={m} showMatch={wanted} />)}</tbody>
                </table>
              </div>
              <ul className="md:hidden">{items.map((m) => <Item key={m.id} m={m} />)}</ul>
              <div className="mt-4 flex items-center justify-between gap-3 text-sm text-ink-2"><span>Showing {count(items.length)} of {count(first.total)}</span>{list.hasNextPage && <Button busy={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>Show more</Button>}</div>
            </div>
          )}
        </div>
      </div>
      <Sheet open={sheet} onOpenChange={setSheet} title="Filters"><Filters facets={first?.facets} /><Button variant="primary" className="mt-4 w-full" onClick={() => setSheet(false)}>Show {first ? plural(first.total, "model") : "models"}</Button></Sheet>
    </Page>
  );
}
