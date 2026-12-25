"use client";

import * as React from "react";
import { ShieldAlert, UserPlus } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { useAuth } from "@/components/shared/auth-provider";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ROLE_LABELS, ROLES, type RoleCode } from "@/lib/constants/roles";

interface ManagedUserRow {
  id: string;
  identityUid: string;
  email: string;
  fullName: string;
  department: string | null;
  isActive: boolean;
  emailVerified: boolean;
  roles: RoleCode[];
}

export default function AdminUsersPage() {
  const { user, loading: authLoading } = useAuth();
  const [users, setUsers] = React.useState<ManagedUserRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [savingId, setSavingId] = React.useState<string | null>(null);

  const [newUid, setNewUid] = React.useState("");
  const [newEmail, setNewEmail] = React.useState("");
  const [newName, setNewName] = React.useState("");
  const [newDept, setNewDept] = React.useState("");
  const [newRole, setNewRole] = React.useState<RoleCode>("RECRUITER");
  const [creating, setCreating] = React.useState(false);

  const canManageUsers = Boolean(user?.permissions.includes("users:manage"));

  const fetchUsers = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/v1/admin/users", {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(body?.error?.message ?? "Unable to load users.");
        setUsers([]);
        return;
      }
      const payload = (await response.json()) as { data?: ManagedUserRow[] };
      setUsers(payload.data ?? []);
    } catch {
      setError("Network error while loading users.");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (!authLoading && canManageUsers) {
      void fetchUsers();
    } else if (!authLoading) {
      setLoading(false);
    }
  }, [authLoading, canManageUsers, fetchUsers]);

  async function handleProvision(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreating(true);
    setError(null);
    try {
      const response = await fetch("/api/v1/admin/users", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identityUid: newUid.trim(),
          email: newEmail.trim(),
          fullName: newName.trim(),
          ...(newDept.trim() ? { department: newDept.trim() } : {}),
          role: newRole,
          emailVerified: true,
        }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(body?.error?.message ?? "Unable to provision user.");
        return;
      }
      setNewUid("");
      setNewEmail("");
      setNewName("");
      setNewDept("");
      await fetchUsers();
    } finally {
      setCreating(false);
    }
  }

  async function handleUpdate(targetId: string, patch: { isActive?: boolean; role?: RoleCode }) {
    setSavingId(targetId);
    setError(null);
    try {
      const response = await fetch(`/api/v1/admin/users/${targetId}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(body?.error?.message ?? "Unable to update user.");
        return;
      }
      await fetchUsers();
    } finally {
      setSavingId(null);
    }
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeader
          title="Users & Roles"
          description="Provision Firebase identities into PostgreSQL and manage authoritative RBAC roles."
          badge={<Badge variant="outline">Super Admin Only</Badge>}
        />

        {!authLoading && !canManageUsers ? (
          <EmptyState
            icon={<ShieldAlert className="h-5 w-5" aria-hidden="true" />}
            title="Restricted Area"
            description="Sign in as a Super Admin to view or modify internal user accounts and role assignments. Server-side authorization is enforced on all endpoints."
          />
        ) : (
          <>
            {error ? (
              <div
                role="alert"
                className="border-destructive/30 bg-status-danger text-status-danger-foreground rounded-md border px-4 py-2.5 text-sm"
              >
                {error}
              </div>
            ) : null}

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <UserPlus className="h-4 w-4" aria-hidden="true" />
                  Provision Internal User
                </CardTitle>
                <CardDescription>
                  Map an existing Firebase Authentication UID to an internal user record and assign
                  one of the five roles. Every change is audit logged.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form
                  onSubmit={handleProvision}
                  className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5"
                >
                  <Input
                    required
                    placeholder="Firebase UID"
                    value={newUid}
                    onChange={(e) => setNewUid(e.target.value)}
                    disabled={creating}
                  />
                  <Input
                    required
                    type="email"
                    placeholder="Work email"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    disabled={creating}
                  />
                  <Input
                    required
                    placeholder="Full name"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    disabled={creating}
                  />
                  <select
                    aria-label="Role"
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value as RoleCode)}
                    disabled={creating}
                    className="border-input bg-background focus-visible:ring-ring h-9 rounded-md border px-3 text-sm focus-visible:outline-none focus-visible:ring-2"
                  >
                    {ROLES.map((role) => (
                      <option key={role} value={role}>
                        {ROLE_LABELS[role]}
                      </option>
                    ))}
                  </select>
                  <Button type="submit" disabled={creating}>
                    {creating ? "Saving..." : "Add User"}
                  </Button>
                </form>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Directory</CardTitle>
                <CardDescription>
                  {loading ? "Loading users..." : `${users.length} provisioned user(s)`}
                </CardDescription>
              </CardHeader>
              <CardContent>
                {loading ? (
                  <p className="text-muted-foreground text-sm">Loading directory...</p>
                ) : users.length === 0 ? (
                  <EmptyState
                    title="No users provisioned"
                    description="Use the form above after creating users in Firebase Authentication."
                  />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="text-muted-foreground border-b text-xs">
                        <tr>
                          <th className="py-2 pr-4 font-medium">User</th>
                          <th className="py-2 pr-4 font-medium">Firebase UID</th>
                          <th className="py-2 pr-4 font-medium">Role</th>
                          <th className="py-2 pr-4 font-medium">Status</th>
                          <th className="py-2 text-right font-medium">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {users.map((row) => (
                          <tr key={row.id}>
                            <td className="py-3 pr-4">
                              <p className="text-foreground font-medium">{row.fullName}</p>
                              <p className="text-muted-foreground text-xs">{row.email}</p>
                            </td>
                            <td className="text-muted-foreground py-3 pr-4 font-mono text-xs">
                              {row.identityUid}
                            </td>
                            <td className="py-3 pr-4">
                              <select
                                aria-label={`Role for ${row.email}`}
                                value={row.roles[0] ?? "RECRUITER"}
                                disabled={savingId === row.id}
                                onChange={(e) =>
                                  void handleUpdate(row.id, { role: e.target.value as RoleCode })
                                }
                                className="border-input bg-background h-8 rounded-md border px-2 text-xs"
                              >
                                {ROLES.map((role) => (
                                  <option key={role} value={role}>
                                    {ROLE_LABELS[role]}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-3 pr-4">
                              <StatusBadge
                                status={row.isActive ? "ACTIVE" : "FAILED"}
                                label={row.isActive ? "Active" : "Disabled"}
                              />
                            </td>
                            <td className="py-3 text-right">
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={savingId === row.id}
                                onClick={() =>
                                  void handleUpdate(row.id, { isActive: !row.isActive })
                                }
                              >
                                {row.isActive ? "Disable" : "Enable"}
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </AppShell>
  );
}
