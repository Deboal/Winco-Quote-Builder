import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useListAircraft, useListAuditLogs, useListDbTables } from "@workspace/api-client-react";
import type { AuditLog } from "@workspace/api-client-react";
import { Loader2, ShieldAlert, Users, Plane, Database, History, PenLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import UserManagement from "./user-management";
import SignatoryManagement from "./signatory-management";

type UserSnapshot = {
  id?: number;
  name?: string;
  email?: string;
  role?: string;
  active?: boolean;
  createdAt?: string;
};

function parseUserSnapshot(value: string | null | undefined): UserSnapshot | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed === "object") return parsed as UserSnapshot;
  } catch {
    return null;
  }
  return null;
}

type FieldChange = { label: string; from?: string; to: string };

function describeUserAudit(log: AuditLog): { summary: string; changes: FieldChange[] } {
  const prev = parseUserSnapshot(log.previousValue);
  const next = parseUserSnapshot(log.newValue);
  const actor = log.userName || "System";
  const target = next?.name ?? prev?.name ?? (log.recordId ? `user #${log.recordId}` : "a user");

  if (log.fieldName === "login") {
    return { summary: `${actor} signed in`, changes: [] };
  }

  if (log.action === "INSERT") {
    const changes: FieldChange[] = [];
    if (next?.email) changes.push({ label: "Email", to: next.email });
    if (next?.role) changes.push({ label: "Role", to: next.role });
    return { summary: `${actor} created ${target}`, changes };
  }

  if (log.action === "DELETE") {
    return { summary: `${actor} deleted ${target}`, changes: [] };
  }

  // UPDATE
  const changes: FieldChange[] = [];
  if (prev && next) {
    if (prev.name !== next.name)
      changes.push({ label: "Name", from: prev.name, to: next.name ?? "" });
    if (prev.email !== next.email)
      changes.push({ label: "Email", from: prev.email, to: next.email ?? "" });
    if (prev.role !== next.role)
      changes.push({ label: "Role", from: prev.role, to: next.role ?? "" });
    if (prev.active !== next.active)
      changes.push({
        label: "Status",
        from: prev.active ? "Active" : "Inactive",
        to: next.active ? "Active" : "Inactive",
      });
  }

  let summary: string;
  if (prev && next && prev.active !== next.active) {
    summary = `${actor} ${next.active ? "reactivated" : "deactivated"} ${target}`;
  } else if (changes.length === 1) {
    summary = `${actor} updated ${target}'s ${changes[0].label.toLowerCase()}`;
  } else if (changes.length > 1) {
    summary = `${actor} updated ${target}`;
  } else {
    summary = `${actor} updated ${target} (password or profile)`;
  }
  return { summary, changes };
}

function AuditDetails({ log }: { log: AuditLog }) {
  if (log.tableName !== "users") {
    return (
      <>
        {log.tableName} {log.recordId ? `#${log.recordId}` : ""}{" "}
        {log.fieldName ? `(${log.fieldName})` : ""}
      </>
    );
  }

  const { summary, changes } = describeUserAudit(log);
  return (
    <div className="space-y-1.5">
      <div className="text-gray-900">{summary}</div>
      {changes.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {changes.map((c, i) => (
            <li
              key={i}
              className="inline-flex items-center gap-1 rounded border bg-gray-50 px-1.5 py-0.5 text-xs"
            >
              <span className="font-medium text-gray-700">{c.label}:</span>
              {c.from !== undefined && (
                <>
                  <span className="text-gray-500 line-through">{c.from || "—"}</span>
                  <span className="text-gray-400">→</span>
                </>
              )}
              <span className="font-medium text-gray-900">{c.to || "—"}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function AdminConsole() {
  const { data: aircraft, isLoading: aircraftLoading } = useListAircraft({ query: { queryKey: ["/api/aircraft"] } });
  const { data: auditLogs, isLoading: auditLoading } = useListAuditLogs({}, { query: { queryKey: ["/api/audit"] } });
  const { data: dbTables, isLoading: dbLoading } = useListDbTables({ query: { queryKey: ["/api/db/tables"] } });

  return (
    <div className="p-6 max-w-[1400px] mx-auto space-y-6">
      <div className="flex items-center gap-3">
        <ShieldAlert className="h-8 w-8 text-primary" />
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-gray-900">Administrator Console</h1>
          <p className="text-muted-foreground mt-1">System configuration, user management, and audit logs.</p>
        </div>
      </div>

      <Tabs defaultValue="users" className="w-full">
        <TabsList className="grid w-full grid-cols-5 lg:w-[750px] bg-sidebar/5 border border-sidebar/10 p-1 rounded-lg">
          <TabsTrigger value="users" className="data-[state=active]:bg-white data-[state=active]:shadow-sm"><Users className="w-4 h-4 mr-2"/> Users</TabsTrigger>
          <TabsTrigger value="signatories" className="data-[state=active]:bg-white data-[state=active]:shadow-sm"><PenLine className="w-4 h-4 mr-2"/> Signatories</TabsTrigger>
          <TabsTrigger value="aircraft" className="data-[state=active]:bg-white data-[state=active]:shadow-sm"><Plane className="w-4 h-4 mr-2"/> Aircraft</TabsTrigger>
          <TabsTrigger value="database" className="data-[state=active]:bg-white data-[state=active]:shadow-sm"><Database className="w-4 h-4 mr-2"/> Database</TabsTrigger>
          <TabsTrigger value="audit" className="data-[state=active]:bg-white data-[state=active]:shadow-sm"><History className="w-4 h-4 mr-2"/> Audit Logs</TabsTrigger>
        </TabsList>
        
        <TabsContent value="users" className="mt-6">
          <UserManagement />
        </TabsContent>

        <TabsContent value="signatories" className="mt-6">
          <SignatoryManagement />
        </TabsContent>

        <TabsContent value="aircraft" className="mt-6">
          <Card className="shadow-sm border-gray-200">
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle>Aircraft Types</CardTitle>
                <CardDescription>Manage aircraft fleet for large project estimates.</CardDescription>
              </div>
              <Button>Add Aircraft</Button>
            </CardHeader>
            <CardContent>
              {aircraftLoading ? <Loader2 className="w-6 h-6 animate-spin text-primary mx-auto my-8" /> : (
                 <ul className="divide-y border rounded-md bg-white overflow-hidden">
                 {aircraft?.map(a => (
                   <li key={a.id} className="p-4 hover:bg-gray-50 flex justify-between items-center transition-colors">
                     <span className="font-medium text-gray-900">{a.name}</span>
                     <span className={`px-2 py-1 rounded text-xs font-medium border ${a.active ? 'bg-green-100 text-green-800 border-green-200' : 'bg-gray-100 text-gray-800 border-gray-200'}`}>
                       {a.active ? 'Active' : 'Inactive'}
                     </span>
                   </li>
                 ))}
               </ul>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="database" className="mt-6">
          <Card className="shadow-sm border-gray-200">
            <CardHeader>
              <CardTitle>Database Viewer</CardTitle>
              <CardDescription>Read-only view into core tables.</CardDescription>
            </CardHeader>
            <CardContent>
              {dbLoading ? <Loader2 className="w-6 h-6 animate-spin text-primary mx-auto my-8" /> : (
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                  {dbTables?.map(t => (
                    <div key={t.name} className="p-4 border rounded-md bg-gray-50 flex flex-col items-center justify-center text-center">
                      <Database className="w-8 h-8 text-gray-400 mb-2" />
                      <span className="font-semibold text-gray-900">{t.name}</span>
                      <span className="text-xs text-gray-500 mt-1">{t.rowCount} rows</span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="audit" className="mt-6">
          <Card className="shadow-sm border-gray-200">
            <CardHeader>
              <CardTitle>Audit Logs</CardTitle>
              <CardDescription>Track changes to quotes and system config.</CardDescription>
            </CardHeader>
            <CardContent>
              {auditLoading ? <Loader2 className="w-6 h-6 animate-spin text-primary mx-auto my-8" /> : (
                <div className="rounded-md border overflow-hidden">
                  <table className="w-full text-sm">
                    <thead className="bg-gray-50 border-b">
                      <tr>
                        <th className="px-4 py-3 text-left font-semibold text-gray-700">Timestamp</th>
                        <th className="px-4 py-3 text-left font-semibold text-gray-700">User</th>
                        <th className="px-4 py-3 text-left font-semibold text-gray-700">Action</th>
                        <th className="px-4 py-3 text-left font-semibold text-gray-700">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y bg-white">
                      {auditLogs?.map(l => (
                        <tr key={l.id} className="hover:bg-gray-50">
                          <td className="px-4 py-3 whitespace-nowrap text-gray-500">{l.timestamp ? new Date(l.timestamp).toLocaleString() : ''}</td>
                          <td className="px-4 py-3 font-medium text-gray-900">{l.userName || 'System'}</td>
                          <td className="px-4 py-3">
                            <span className="px-2 py-1 bg-gray-100 rounded text-xs font-mono border text-gray-700">{l.action}</span>
                          </td>
                          <td className="px-4 py-3 text-gray-600">
                            <AuditDetails log={l} />
                          </td>
                        </tr>
                      ))}
                      {auditLogs?.length === 0 && (
                        <tr><td colSpan={4} className="p-8 text-center text-gray-500">No audit logs found.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
