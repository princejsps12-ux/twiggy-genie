"use client";

import Link from "next/link";
import { rupeesFromPaise } from "@/lib/money";
import { useEffect, useState, type FormEvent } from "react";
import { allergenNames, cityAreas, cityNames } from "@/server/catalog";
import { diets } from "@/server/validation";

type Profile = {
  city: string;
  diet: string;
  allergens: string[];
  address: string | null;
  area: string;
  defaultBudgetPaise: number | null;
};

const dietLabels = { veg: "Vegetarian", nonveg: "Non-vegetarian", jain: "Jain", eggetarian: "Eggetarian" };

function ProfileFields({ profile }: { profile: Profile | null }) {
  const [city, setCity] = useState((profile?.city ?? cityNames[0]) as keyof typeof cityAreas);
  const [area, setArea] = useState(profile?.area ?? "centre");
  return (
    <>
      <div className="pair">
        <label>City<select name="city" value={city} onChange={(event) => { setCity(event.target.value as keyof typeof cityAreas); setArea("centre"); }}>{cityNames.map((city) => <option key={city}>{city}</option>)}</select></label>
        <label>Diet<select name="diet" defaultValue={profile?.diet}>{diets.map((diet) => <option key={diet} value={diet}>{dietLabels[diet]}</option>)}</select></label>
      </div>
      <fieldset><legend>Allergens</legend><div className="allergen-options">
        {allergenNames.map((allergen) => <label key={allergen}><input type="checkbox" name="allergens" value={allergen} defaultChecked={profile?.allergens.includes(allergen)} />{allergen.replace("_", " ")}</label>)}
      </div></fieldset>
      <label>Delivery address<input name="address" defaultValue={profile?.address ?? ""} maxLength={300} autoComplete="street-address" /></label>
      <label>Delivery area<select name="area" value={area} onChange={(event) => setArea(event.target.value)}>
        <option value="centre">City centre (approximate ETA)</option>
        {cityAreas[city].map(([name]) => <option key={name}>{name}</option>)}
      </select></label>
      <label>Default budget (₹)<input name="budget" type="number" min="1" max="1000000" required defaultValue={profile?.defaultBudgetPaise == null ? 500 : rupeesFromPaise(profile.defaultBudgetPaise)} /></label>
    </>
  );
}

function profileFromForm(form: FormData) {
  return {
    city: form.get("city"),
    diet: form.get("diet"),
    allergens: form.getAll("allergens"),
    address: String(form.get("address") ?? "").trim() || null,
    area: form.get("area"),
    budget: Number(form.get("budget")),
  };
}

async function send(path: string, method: string, data?: unknown) {
  const response = await fetch(path, {
    method,
    headers: data ? { "Content-Type": "application/json" } : undefined,
    body: data ? JSON.stringify(data) : undefined,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "Request failed.");
  return result;
}

export default function AccountPanel() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [token, setToken] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/profile").then(async (response) => {
      if (response.status === 401) return null;
      if (!response.ok) throw new Error("Could not load your profile.");
      return (await response.json()).profile as Profile;
    }).then((value) => {
      if (active) setProfile(value);
    }).catch(() => {
      if (active) setStatus("Could not load your profile.");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setStatus("");
    try {
      await action();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(async () => {
      if (profile) {
        const result = await send("/api/profile", "PUT", profileFromForm(form));
        setProfile(result.profile);
        setStatus("Profile saved.");
        return;
      }

      const credentials = { email: form.get("email"), password: form.get("password") };
      await send(`/api/${mode}`, "POST", mode === "signup" ? { ...credentials, profile: profileFromForm(form) } : credentials);
      setProfile((await send("/api/profile", "GET")).profile);
    });
  }

  if (loading) return <p role="status">Loading profile…</p>;

  return (
    <section className="panel" aria-label={profile ? "Dining profile" : "Account"}>
      <div className="heading">
        <h2>{profile ? "Dining profile" : mode === "login" ? "Sign in" : "Create account"}</h2>
        {profile && <button className="quiet" disabled={busy} onClick={() => void run(async () => {
          await send("/api/logout", "POST");
          setProfile(null);
          setToken("");
        })}>Sign out</button>}
      </div>
      <form key={profile ? "profile" : mode} onSubmit={submit}>
        {!profile && <>
          <label>Email<input name="email" type="email" required autoComplete="email" /></label>
          <label>Password<input name="password" type="password" minLength={10} maxLength={128} required autoComplete={mode === "signup" ? "new-password" : "current-password"} /></label>
        </>}
        {(profile || mode === "signup") && <ProfileFields profile={profile} />}
        <button type="submit" disabled={busy}>{profile ? "Save profile" : mode === "login" ? "Sign in" : "Create account"}</button>
      </form>
      {profile ? (
        <div className="token">
          <Link href="/chat">Open Genie chat</Link>
          <button className="quiet" disabled={busy} onClick={() => void run(async () => {
            setToken((await send("/api/mcp-token", "POST")).token);
          })}>Create MCP token</button>
          {token && <label>MCP bearer token<input value={token} readOnly onFocus={(event) => event.target.select()} /></label>}
        </div>
      ) : (
        <button className="quiet" disabled={busy} onClick={() => {
          setMode(mode === "login" ? "signup" : "login");
          setStatus("");
        }}>{mode === "login" ? "Create an account" : "Back to sign in"}</button>
      )}
      {status && <p role="status">{status}</p>}
    </section>
  );
}
