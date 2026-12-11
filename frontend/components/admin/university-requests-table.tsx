"use client";

import { Check, X } from "lucide-react";
import { useMemo, useState } from "react";
import { ShadcnTable, type ST_ColumnDef } from "@/components/ui/shadcn-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type { UniversityRequest } from "@/lib/admin";
import { api } from "@/lib/client-api";
import { ActionDialog } from "./action-dialog";
import { FilterSelect, REPORT_STATUS_OPTIONS, ReportStatusBadge, When } from "./bits";
import { useAdminList, type ListConfig } from "./use-admin-list";
import { sortable, useAdminTable } from "./use-admin-table";

const LIST: ListConfig = { path: "/admin/university-requests", defaultSort: "createdAt", filters: { status: "open" } };

const DIVISIONS = ["dhaka", "chattogram", "rajshahi", "khulna", "barishal", "sylhet", "rangpur", "mymensingh"];

type Form = {
  slug: string;
  name: string;
  shortName: string;
  type: "public" | "private";
  division: string;
  district: string;
  domains: string;
};

/** "Shahjalal University of Science & Technology" → "shahjalal-university-of-science-technology". */
const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** Initials of the capitalised words: "Shahjalal University of Science & Technology" → "SUST". */
const initials = (s: string) =>
  s
    .split(/\s+/)
    .filter((w) => /^[A-Z]/.test(w))
    .map((w) => w[0])
    .join("");

const prefill = (r: UniversityRequest): Form => ({
  slug: slugify(r.universityName),
  name: r.universityName,
  shortName: initials(r.universityName),
  type: "public",
  division: "dhaka",
  district: "",
  domains: r.domain,
});

/** Students asking for their university to be added: approve (creates it) or reject. */
export function UniversityRequestsTable() {
  const list = useAdminList<UniversityRequest>(LIST);
  const [approving, setApproving] = useState<UniversityRequest | null>(null);
  const [rejecting, setRejecting] = useState<UniversityRequest | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const set = (patch: Partial<Form>) => setForm((f) => (f ? { ...f, ...patch } : f));

  const domains = (form?.domains ?? "")
    .split(",")
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
  const complete = !!form && !!form.slug.trim() && !!form.name.trim() && !!form.shortName.trim() && !!form.district.trim() && domains.length > 0;

  const columns = useMemo<ST_ColumnDef<UniversityRequest>[]>(
    () => [
      { accessorKey: "universityName", header: "University", size: 280 },
      {
        accessorKey: "domain",
        header: "Domain",
        size: 170,
        Cell: ({ row }) => <Badge variant="outline" className="font-mono">{row.original.domain}</Badge>,
      },
      { accessorKey: "email", header: "Asked by", size: 220 },
      { accessorKey: "status", header: "Status", size: 110, Cell: ({ row }) => <ReportStatusBadge status={row.original.status} /> },
      { accessorKey: "createdAt", header: "Asked", size: 130, ...sortable, Cell: ({ row }) => <When iso={row.original.createdAt} /> },
    ],
    [],
  );

  const table = useAdminTable(list, columns, {
    empty: "No university requests waiting. 🎓",
    enableRowActions: true,
    renderRowActions: ({ row: { original: r } }) =>
      r.status === "open" ? (
        <div className="flex justify-end gap-1">
          <Button
            size="xs"
            onClick={() => {
              setForm(prefill(r));
              setApproving(r);
            }}
          >
            <Check /> Approve
          </Button>
          <Button size="xs" variant="destructive" onClick={() => setRejecting(r)}>
            <X /> Reject
          </Button>
        </div>
      ) : null,
    displayColumnDefOptions: { "st-row-actions": { header: "Actions", size: 190 } },
    renderTopToolbarCustomActions: () => (
      <FilterSelect label="Status" value={list.filters.status} onChange={(v) => list.setFilter("status", v)} options={REPORT_STATUS_OPTIONS} />
    ),
  });

  return (
    <>
      <ShadcnTable table={table} />

      <ActionDialog
        key={`approve-${approving?.id}`}
        open={approving !== null && form !== null}
        onOpenChange={(o) => !o && setApproving(null)}
        title="Add this university"
        description={approving ? `Requested by ${approving.email}. Students with these domains can sign up right away.` : undefined}
        confirmLabel="Approve and add"
        wide
        disabled={!complete}
        onConfirm={async () => {
          const next = await api<UniversityRequest>(`/admin/university-requests/${approving!.id}/approve`, {
            method: "POST",
            body: {
              slug: form!.slug.trim(),
              name: form!.name.trim(),
              shortName: form!.shortName.trim(),
              type: form!.type,
              division: form!.division,
              district: form!.district.trim(),
              domains,
            },
          });
          list.replaceItem((r) => r.id === next.id, next);
          return `${form!.name.trim()} is on OnlyYou now. 🎉`;
        }}
      >
        {form && (
          <FieldGroup className="grid gap-3 sm:grid-cols-2">
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor="uni-name">Name</FieldLabel>
              <Input id="uni-name" value={form.name} onChange={(e) => set({ name: e.target.value })} />
            </Field>
            <Field>
              <FieldLabel htmlFor="uni-short">Short name</FieldLabel>
              <Input id="uni-short" value={form.shortName} onChange={(e) => set({ shortName: e.target.value })} />
            </Field>
            <Field>
              <FieldLabel htmlFor="uni-slug">Slug</FieldLabel>
              <Input id="uni-slug" className="font-mono" value={form.slug} onChange={(e) => set({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-") })} />
            </Field>
            <Field>
              <FieldLabel htmlFor="uni-type">Type</FieldLabel>
              <NativeSelect id="uni-type" className="w-full" value={form.type} onChange={(e) => set({ type: e.target.value as Form["type"] })}>
                <NativeSelectOption value="public">Public</NativeSelectOption>
                <NativeSelectOption value="private">Private</NativeSelectOption>
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor="uni-division">Division</FieldLabel>
              <NativeSelect id="uni-division" className="w-full" value={form.division} onChange={(e) => set({ division: e.target.value })}>
                {DIVISIONS.map((d) => (
                  <NativeSelectOption key={d} value={d}>
                    {d.charAt(0).toUpperCase() + d.slice(1)}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor="uni-district">District</FieldLabel>
              <Input id="uni-district" placeholder="e.g. Sylhet" value={form.district} onChange={(e) => set({ district: e.target.value })} />
            </Field>
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor="uni-domains">Email domains</FieldLabel>
              <Input id="uni-domains" className="font-mono" value={form.domains} onChange={(e) => set({ domains: e.target.value })} />
              <FieldDescription>Comma-separated, e.g. student.sust.edu, sust.edu</FieldDescription>
            </Field>
          </FieldGroup>
        )}
      </ActionDialog>

      <ActionDialog
        key={`reject-${rejecting?.id}`}
        open={rejecting !== null}
        onOpenChange={(o) => !o && setRejecting(null)}
        title={`Reject ${rejecting?.universityName ?? ""}?`}
        description="The request is closed and the university is not added."
        confirmLabel="Reject"
        destructive
        onConfirm={async () => {
          const next = await api<UniversityRequest>(`/admin/university-requests/${rejecting!.id}/reject`, { method: "POST", body: {} });
          list.replaceItem((r) => r.id === next.id, next);
          return "Request rejected.";
        }}
      />
    </>
  );
}
