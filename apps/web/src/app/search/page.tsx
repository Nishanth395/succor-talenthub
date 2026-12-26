"use client";

import * as React from "react";
import Link from "next/link";
import { Info, Search, ShieldAlert } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { useAuth } from "@/components/shared/auth-provider";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

interface SemanticHit {
  candidateId: string;
  resumeVersionId: string;
  fullName: string;
  currentTitle: string | null;
  currentCompany: string | null;
  locationCity: string | null;
  similarityScore: number;
  modelName: string;
}

export default function SemanticSearchPage() {
  const { user, loading: authLoading } = useAuth();
  const [query, setQuery] = React.useState("");
  const [hits, setHits] = React.useState<SemanticHit[]>([]);
  const [model, setModel] = React.useState<string | null>(null);
  const [searching, setSearching] = React.useState(false);
  const [hasSearched, setHasSearched] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const canSearch = Boolean(
    user &&
    (user.roles.includes("RECRUITER") ||
      user.roles.includes("MANAGER") ||
      user.roles.includes("SUPER_ADMIN")),
  );

  async function handleSearch(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (query.trim().length < 3) return;
    setSearching(true);
    setHasSearched(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/search/semantic?q=${encodeURIComponent(query.trim())}`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(body?.error?.message ?? "Semantic search is currently unavailable.");
        setHits([]);
        return;
      }
      const payload = (await res.json()) as {
        data?: SemanticHit[];
        meta?: { model?: string };
      };
      setHits(payload.data ?? []);
      setModel(payload.meta?.model ?? null);
    } catch {
      setError("Network error during semantic search.");
    } finally {
      setSearching(false);
    }
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeader
          title="Semantic Candidate Search"
          description="Vector similarity search powered by pgvector and the private FastAPI AI service."
        />

        <div className="border-primary/25 bg-muted/40 text-muted-foreground flex items-start gap-2.5 rounded-md border px-4 py-3 text-xs">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Assistive AI only — similarity scores never trigger automatic shortlisting, rejection,
            or hiring decisions. Document processing stays disabled until regional compliance checks
            are approved.
          </span>
        </div>

        {!authLoading && !canSearch ? (
          <Card>
            <CardContent className="flex items-center gap-3 p-6 text-sm">
              <ShieldAlert className="text-destructive h-5 w-5 shrink-0" aria-hidden="true" />
              <span>
                Only authorized Recruiters, Managers, and Super Admins can search the unrestricted
                candidate pool.
              </span>
            </CardContent>
          </Card>
        ) : (
          <>
            <form onSubmit={handleSearch} className="flex gap-2">
              <div className="relative max-w-2xl flex-1">
                <Search
                  className="text-muted-foreground absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
                  aria-hidden="true"
                />
                <Input
                  required
                  minLength={3}
                  className="pl-9"
                  placeholder="Describe skills, experience, or role (e.g., Cloud SQL PostgreSQL architect with FastAPI)"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              <Button type="submit" disabled={searching}>
                {searching ? "Searching..." : "Search"}
              </Button>
            </form>

            {error ? (
              <div
                role="alert"
                className="border-destructive/40 bg-destructive/10 text-destructive rounded-md border px-4 py-3 text-sm"
              >
                {error}
              </div>
            ) : null}

            {!hasSearched ? (
              <EmptyState
                icon={<Search className="h-6 w-6" aria-hidden="true" />}
                title="Search candidates semantically"
                description="Enter at least 3 characters to query candidate resume embeddings."
              />
            ) : hits.length === 0 && !error ? (
              <EmptyState
                icon={<Search className="h-6 w-6" aria-hidden="true" />}
                title="No matching embeddings yet"
                description="Once resume parsing and embeddings are enabled for asia-south1, matches appear here."
              />
            ) : hits.length > 0 ? (
              <div className="space-y-3">
                {model ? (
                  <p className="text-muted-foreground text-xs">
                    Embedding model: <span className="font-mono">{model}</span>
                  </p>
                ) : null}
                {hits.map((hit) => (
                  <Link
                    key={hit.resumeVersionId}
                    href={`/candidates/${hit.candidateId}`}
                    className="block"
                  >
                    <Card className="hover:border-primary/40 transition-colors">
                      <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
                        <div>
                          <CardTitle className="text-base">{hit.fullName}</CardTitle>
                          <CardDescription className="text-xs">
                            {[hit.currentTitle, hit.currentCompany, hit.locationCity]
                              .filter(Boolean)
                              .join(" · ") || "Candidate"}
                          </CardDescription>
                        </div>
                        <Badge variant="secondary" className="font-mono">
                          {(hit.similarityScore * 100).toFixed(1)}% match
                        </Badge>
                      </CardHeader>
                    </Card>
                  </Link>
                ))}
              </div>
            ) : null}
          </>
        )}
      </div>
    </AppShell>
  );
}
