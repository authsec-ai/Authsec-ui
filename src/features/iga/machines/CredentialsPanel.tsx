/**
 * Credentials: AuthSec tokens an agent gets when it runs in an OpenShell
 * sandbox on a machine (authsec-cli run --sandbox openshell). An admin makes
 * a standing grant: the agent, running as a machine account, gets
 * short-lived tokens for a resource server, acting as the claimed agent
 * client, on behalf of a user. OpenShell keeps the token out of the agent's
 * reach and adds it only to requests to that resource server.
 */

import { useMemo, useState } from "react";
import { toast } from "react-hot-toast";

import {
  useCreateCredentialGrantMutation,
  useListCredentialGrantsQuery,
  useRevokeCredentialGrantMutation,
  type CredentialGrant,
} from "@/app/api/agentkitApi";
import { useGetAdminUsersQuery } from "@/app/api/admin/usersApi";
import {
  useListDiscoveredAgentsQuery,
  type DiscoverySource,
} from "@/app/api/discoveryApi";
import { useListWorkspaceClientsQuery } from "@/app/api/mcpClientsApi";
import { useListResourceServersQuery } from "@/app/api/resourceServersApi";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { agoText } from "@/features/iga/shared/labels";

import { MUTED } from "./MachineParts";
import {
  grantFormProblem,
  grantMachineWord,
  lifetimeWord,
  machineAgentId,
  machineUsers,
  type GrantForm,
} from "./machinesModel";

const SELECT =
  "h-9 w-full rounded-md border border-(--color-border-subtle) bg-(--color-surface-raised) px-2 text-sm";
const LIFETIMES = [300, 900, 1800, 3600];

export function CredentialsPanel({ source }: { source: DiscoverySource }) {
  const q = useListCredentialGrantsQuery({ discovery_source_id: source.id });
  const [adding, setAdding] = useState(false);
  const [revoking, setRevoking] = useState<CredentialGrant | null>(null);
  const grants = q.data?.grants ?? [];

  return (
    <div className="space-y-3">
      <p className={`max-w-3xl text-sm ${MUTED}`}>
        An agent started in an OpenShell sandbox on this machine (
        <code>authsec-cli run --sandbox openshell</code>) gets a short-lived
        AuthSec token for each resource server granted here. OpenShell keeps the
        token out of the agent&apos;s reach and adds it only to requests to that
        resource server. Tokens are revoked when the agent exits.
      </p>
      {q.data && !q.data.tokens_available ? (
        <p role="alert" className="text-sm text-(--color-warning-text)">
          This deployment does not issue AuthSec tokens yet (the server setting
          XAA_NATIVE_SEALER is off). Grants are kept and take effect once it is
          on.
        </p>
      ) : null}
      {source.actuation_state !== "on" ? (
        <p className="text-sm text-(--color-warning-text)">
          Turn enforcement on for this machine (Enforcement and SIEM) before its
          agents can get tokens: the machine asks for them with the credential
          it receives then.
        </p>
      ) : null}
      <div>
        <Button size="sm" onClick={() => setAdding(true)}>
          Grant a credential
        </Button>
      </div>
      {q.isLoading ? (
        <p className={`text-sm ${MUTED}`}>Loading…</p>
      ) : q.isError ? (
        <p className="text-sm text-(--color-danger-text)">
          The credential grants could not be loaded.
        </p>
      ) : grants.length === 0 ? (
        <p className={`text-sm ${MUTED}`}>
          No credentials granted. Grant one to let an agent call a resource
          server registered in AuthSec from its sandbox.
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Agent</TableHead>
              <TableHead>Resource server</TableHead>
              <TableHead>Acts as</TableHead>
              <TableHead>On behalf of</TableHead>
              <TableHead>Scopes</TableHead>
              <TableHead>Token lifetime</TableHead>
              <TableHead>Machines</TableHead>
              <TableHead className="w-24" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {grants.map((g) => (
              <TableRow key={g.id}>
                <TableCell>
                  <div className="font-mono text-xs">{g.agent_id}</div>
                  <div className={`text-xs ${MUTED}`}>as {g.local_user}</div>
                </TableCell>
                <TableCell>
                  <div>{g.resource_name}</div>
                  <div className={`font-mono text-xs break-all ${MUTED}`}>
                    {g.resource_uri}
                  </div>
                </TableCell>
                <TableCell className="text-xs">{g.client_name}</TableCell>
                <TableCell className="text-xs">
                  {g.on_behalf_of_email}
                </TableCell>
                <TableCell className="font-mono text-xs">
                  {g.scopes.join(" ")}
                </TableCell>
                <TableCell className="text-xs">
                  {lifetimeWord(g.max_ttl_seconds)}
                  {g.live_tokens > 0 ? (
                    <div className={MUTED}>{g.live_tokens} live</div>
                  ) : null}
                </TableCell>
                <TableCell className="text-xs">
                  {grantMachineWord(g, source.id)}
                  <div className={MUTED}>since {agoText(g.created_at)}</div>
                </TableCell>
                <TableCell>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setRevoking(g)}
                  >
                    Revoke
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {adding ? (
        <GrantDialog source={source} onClose={() => setAdding(false)} />
      ) : null}
      <RevokeDialog grant={revoking} onClose={() => setRevoking(null)} />
    </div>
  );
}

function GrantDialog({
  source,
  onClose,
}: {
  source: DiscoverySource;
  onClose: () => void;
}) {
  const agents = useListDiscoveredAgentsQuery({
    source: "vm_sensor",
    discovery_source_id: source.id,
    limit: 200,
  });
  const resources = useListResourceServersQuery();
  const users = useGetAdminUsersQuery({ page: 1, limit: 200 });
  const [form, setForm] = useState<GrantForm>({
    agentId: "",
    localUser: "",
    resourceServerId: "",
    clientId: "",
    scopes: [],
    onBehalfOf: "",
    maxTTLSeconds: 900,
  });
  const [thisMachine, setThisMachine] = useState(true);
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const clients = useListWorkspaceClientsQuery(
    { resourceServerId: form.resourceServerId },
    { skip: !form.resourceServerId },
  );
  const [create, creating] = useCreateCredentialGrantMutation();
  const set = (patch: Partial<GrantForm>) =>
    setForm((f) => ({ ...f, ...patch }));

  const agentRows = useMemo(() => agents.data?.agents ?? [], [agents.data]);
  const agentIds = useMemo(
    () => [...new Set(agentRows.map(machineAgentId).filter(Boolean))].sort(),
    [agentRows],
  );
  const accounts = useMemo(
    () =>
      [
        ...new Set(
          agentRows
            .filter((a) => machineAgentId(a) === form.agentId)
            .flatMap(machineUsers),
        ),
      ].filter((u) => u !== "root"),
    [agentRows, form.agentId],
  );
  const rs = (resources.data ?? []).find((r) => r.id === form.resourceServerId);
  const agentClients = (clients.data ?? []).filter(
    (c) =>
      c.client_kind === "agent" &&
      c.status === "approved" &&
      !c.adopted_elsewhere,
  );
  const problem = grantFormProblem(form);

  const save = async () => {
    if (problem) return;
    setError(null);
    try {
      await create({
        agent_id: form.agentId,
        local_user: form.localUser,
        resource_server_id: form.resourceServerId,
        client_id: form.clientId,
        scopes: form.scopes,
        on_behalf_of: form.onBehalfOf,
        max_ttl_seconds: form.maxTTLSeconds,
        discovery_source_id: thisMachine ? source.id : null,
        comment: comment.trim(),
      }).unwrap();
      toast.success(
        `Granted. ${form.agentId} gets tokens for ${rs?.name ?? "the resource server"} the next time it starts in a sandbox.`,
      );
      onClose();
    } catch (e) {
      const err = e as { status?: number; data?: { error?: string } };
      setError(
        err.status === 403
          ? "Your role cannot grant credentials: it needs discovery:admin."
          : (err.data?.error ?? "The grant could not be saved."),
      );
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Grant a credential</DialogTitle>
          <DialogDescription>
            The agent gets short-lived AuthSec tokens for one resource server
            while it runs in a sandbox, acting for a person you choose.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid gap-1">
            <Label htmlFor="cg-agent">Agent</Label>
            <Input
              id="cg-agent"
              list="cg-agents"
              value={form.agentId}
              placeholder="codex"
              onChange={(e) =>
                set({ agentId: e.target.value.trim().toLowerCase() })
              }
            />
            <datalist id="cg-agents">
              {agentIds.map((a) => (
                <option key={a} value={a} />
              ))}
            </datalist>
          </div>
          <div className="grid gap-1">
            <Label htmlFor="cg-account">Machine account it runs as</Label>
            <Input
              id="cg-account"
              list="cg-accounts"
              value={form.localUser}
              placeholder={accounts[0] ?? "the account's name"}
              onChange={(e) => set({ localUser: e.target.value.trim() })}
            />
            <datalist id="cg-accounts">
              {accounts.map((u) => (
                <option key={u} value={u} />
              ))}
            </datalist>
            <p className={`text-xs ${MUTED}`}>
              The machine gives tokens only to the agent running as this
              account, so other accounts on a shared machine cannot use them.
            </p>
          </div>
          <div className="grid gap-1">
            <Label htmlFor="cg-rs">Resource server</Label>
            <select
              id="cg-rs"
              className={SELECT}
              value={form.resourceServerId}
              onChange={(e) =>
                set({
                  resourceServerId: e.target.value,
                  clientId: "",
                  scopes: [],
                })
              }
            >
              <option value="">Choose…</option>
              {(resources.data ?? []).map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} ({r.resource_uri})
                </option>
              ))}
            </select>
          </div>
          {form.resourceServerId ? (
            <div className="grid gap-1">
              <Label htmlFor="cg-client">Agent client the token names</Label>
              <select
                id="cg-client"
                className={SELECT}
                value={form.clientId}
                onChange={(e) => set({ clientId: e.target.value })}
              >
                <option value="">Choose…</option>
                {agentClients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.client_name || c.client_id}
                  </option>
                ))}
              </select>
              {clients.isSuccess && agentClients.length === 0 ? (
                <p className="text-xs text-(--color-warning-text)">
                  No agent client is approved for this resource server. Claim
                  the agent in Discovery and register it with the resource
                  server first.
                </p>
              ) : null}
            </div>
          ) : null}
          {rs ? (
            <fieldset className="grid gap-1">
              <legend className="text-sm font-medium">Scopes</legend>
              <div className="flex flex-wrap gap-3">
                {rs.scopes_supported.map((sc) => (
                  <label key={sc} className="flex items-center gap-1 text-sm">
                    <input
                      type="checkbox"
                      checked={form.scopes.includes(sc)}
                      onChange={(e) =>
                        set({
                          scopes: e.target.checked
                            ? [...form.scopes, sc]
                            : form.scopes.filter((x) => x !== sc),
                        })
                      }
                    />
                    <span className="font-mono text-xs">{sc}</span>
                  </label>
                ))}
              </div>
              <p className={`text-xs ${MUTED}`}>
                A token carries only the scopes chosen here that the person
                still holds on the resource server when it is issued.
              </p>
            </fieldset>
          ) : null}
          <div className="grid gap-1">
            <Label htmlFor="cg-user">On behalf of</Label>
            <select
              id="cg-user"
              className={SELECT}
              value={form.onBehalfOf}
              onChange={(e) => set({ onBehalfOf: e.target.value })}
            >
              <option value="">Choose…</option>
              {(users.data?.users ?? [])
                .filter((u) => u.active)
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.email}
                  </option>
                ))}
            </select>
          </div>
          <div className="flex flex-wrap gap-4">
            <div className="grid gap-1">
              <Label htmlFor="cg-ttl">Token lifetime</Label>
              <select
                id="cg-ttl"
                className={SELECT}
                value={form.maxTTLSeconds}
                onChange={(e) => set({ maxTTLSeconds: Number(e.target.value) })}
              >
                {LIFETIMES.map((s) => (
                  <option key={s} value={s}>
                    {lifetimeWord(s)}
                  </option>
                ))}
              </select>
            </div>
            <label className="flex items-center gap-2 self-end text-sm">
              <input
                type="checkbox"
                checked={thisMachine}
                onChange={(e) => setThisMachine(e.target.checked)}
              />
              Only on this machine ({source.display_name})
            </label>
          </div>
          <p className={`text-xs ${MUTED}`}>
            One token per agent run, valid for this long; start the agent again
            for a new one.
          </p>
          <div className="grid gap-1">
            <Label htmlFor="cg-comment">Why (optional)</Label>
            <Input
              id="cg-comment"
              value={comment}
              maxLength={500}
              onChange={(e) => setComment(e.target.value)}
            />
          </div>
        </div>
        {error ? (
          <p className="text-sm text-(--color-danger-text)">{error}</p>
        ) : problem ? (
          <p className={`text-xs ${MUTED}`}>{problem}</p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={() => void save()}
            disabled={!!problem || creating.isLoading}
          >
            {creating.isLoading ? "Granting…" : "Grant"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RevokeDialog({
  grant,
  onClose,
}: {
  grant: CredentialGrant | null;
  onClose: () => void;
}) {
  const [revoke, state] = useRevokeCredentialGrantMutation();
  const [error, setError] = useState<string | null>(null);
  const confirm = async () => {
    if (!grant) return;
    setError(null);
    try {
      const r = await revoke(grant.id).unwrap();
      toast.success(
        r.tokens_revoked > 0
          ? `Revoked, with ${r.tokens_revoked} live token${r.tokens_revoked === 1 ? "" : "s"}.`
          : "Revoked.",
      );
      onClose();
    } catch {
      setError("The grant could not be revoked.");
    }
  };
  return (
    <Dialog open={!!grant} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Revoke this credential?</DialogTitle>
          <DialogDescription>
            {grant
              ? `${grant.agent_id} gets no more tokens for ${grant.resource_name}, and the tokens it holds now stop working.`
              : null}
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <p className="text-sm text-(--color-danger-text)">{error}</p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={() => void confirm()}
            disabled={state.isLoading}
          >
            {state.isLoading ? "Revoking…" : "Revoke"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
