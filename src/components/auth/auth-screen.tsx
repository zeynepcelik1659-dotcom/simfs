"use client";

import { useState } from "react";
import {
  HardDrive,
  Lock,
  Mail,
  ShieldCheck,
  User as UserIcon,
  Users,
  Boxes,
  ScrollText,
  Zap,
  Loader2,
  Eye,
  EyeOff,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Checkbox } from "@/components/ui/checkbox";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  passwordStrength,
  validateEmail,
  validateUsername,
} from "@/lib/auth/accounts";
import { useSim } from "@/store/sim";
import { cn } from "@/lib/utils";

const GROUPS = [
  { name: "students", label: "students — öğrenciler" },
  { name: "developers", label: "developers — geliştiriciler" },
  { name: "users", label: "users — genel kullanıcılar" },
];

export function AuthScreen() {
  const { login, register, loginGuest, db, authBusy, stat } = useSim();
  const [tab, setTab] = useState("login");

  const [lu, setLu] = useState("");
  const [lp, setLp] = useState("");
  const [remember, setRemember] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [loginErr, setLoginErr] = useState<string | null>(null);

  const [ru, setRu] = useState("");
  const [re, setRe] = useState("");
  const [rp, setRp] = useState("");
  const [rp2, setRp2] = useState("");
  const [rg, setRg] = useState("students");
  const [regErr, setRegErr] = useState<string | null>(null);

  const firstUser = db.users.length === 0;
  const strength = passwordStrength(rp);

  async function doLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoginErr(null);
    const err = await login(lu.trim(), lp, remember);
    if (err) setLoginErr(err);
    else toast.success(`Hoş geldin, ${lu}`, { description: "Disk bağlandı." });
  }

  async function doRegister(e: React.FormEvent) {
    e.preventDefault();
    setRegErr(null);
    const nameErr = validateUsername(ru.trim());
    if (nameErr) return setRegErr(nameErr);
    const mailErr = validateEmail(re.trim());
    if (mailErr) return setRegErr(mailErr);
    if (rp.length < 8) return setRegErr("Parola en az 8 karakter olmalı");
    if (rp !== rp2) return setRegErr("Parolalar eşleşmiyor");

    const err = await register({
      name: ru.trim(),
      email: re.trim(),
      password: rp,
      groupName: rg,
    });
    if (err) return setRegErr(err);

    toast.success(`Hesap oluşturuldu: ${ru}`, {
      description: firstUser
        ? "İlk kullanıcı olduğun için uid 0 (root) yetkisi verildi."
        : `/home/${ru.trim()} dizini 0700 izniyle oluşturuldu.`,
    });
    setLu(ru.trim());
    setLp("");
    setTab("login");
  }

  return (
    <div className="grid min-h-dvh w-full lg:grid-cols-[1.15fr_1fr]">
      {/* ---------------- Sol: tanıtım ---------------- */}
      <div className="relative hidden overflow-hidden border-r bg-muted/30 grid-bg lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div>
          <div className="flex items-center gap-3">
            <div className="flex size-11 items-center justify-center rounded-xl bg-primary text-primary-foreground">
              <HardDrive className="size-6" />
            </div>
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">SimFS</h1>
              <p className="text-xs text-muted-foreground">
                Dosya Sistemi Simülatörü · İşletim Sistemleri
              </p>
            </div>
          </div>

          <p className="mt-10 max-w-lg text-lg leading-relaxed text-muted-foreground">
            Bu bir animasyon değil.{" "}
            <span className="text-foreground">
              Gerçekten çalışan bir dosya sistemi çekirdeği
            </span>{" "}
            — superblock, inode tablosu, blok bitmap&apos;i, dizin girdileri ve
            write-ahead journal ile.
          </p>

          <div className="mt-8 grid max-w-lg gap-3">
            {[
              {
                icon: Boxes,
                title: "Gerçek inode yapısı",
                desc: "12 doğrudan + tek/çift dolaylı blok işaretçisi, nlink sayacı, hard & sembolik bağ",
              },
              {
                icon: ShieldCheck,
                title: "Tam UNIX izin modeli",
                desc: "rwx × sahip/grup/diğer, oktal chmod, umask, sticky bit, setuid/setgid, kota",
              },
              {
                icon: ScrollText,
                title: "Adım adım işlem günlüğü",
                desc: "Her mkdir, her yazma, her silme — çekirdeğin attığı adımlar tek tek",
              },
              {
                icon: Zap,
                title: "Çökme & kurtarma",
                desc: "Elektrik kesintisi simüle et, journal replay ve fsck ile diski kurtar",
              },
            ].map((f) => (
              <div
                key={f.title}
                className="flex gap-3 rounded-lg border bg-background/60 p-3 backdrop-blur"
              >
                <f.icon className="mt-0.5 size-4 shrink-0 text-primary" />
                <div>
                  <div className="text-sm font-medium">{f.title}</div>
                  <div className="text-xs text-muted-foreground">{f.desc}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-10 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {stat && (
            <>
              <Badge variant="secondary" className="mono">
                {stat.totalBlocks} blok × {stat.blockSize} B
              </Badge>
              <Badge variant="secondary" className="mono">
                {stat.totalInodes} inode
              </Badge>
              <Badge variant="secondary" className="mono">
                {stat.freeDataBlocks} boş blok
              </Badge>
            </>
          )}
          <Badge variant="secondary" className="mono">
            {db.users.length} kayıtlı kullanıcı
          </Badge>
        </div>
      </div>

      {/* ---------------- Sağ: form ---------------- */}
      <div className="flex items-center justify-center p-6">
        <div className="w-full max-w-md">
          <div className="mb-6 flex items-center gap-3 lg:hidden">
            <div className="flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground">
              <HardDrive className="size-5" />
            </div>
            <div>
              <h1 className="text-xl font-semibold">SimFS</h1>
              <p className="text-xs text-muted-foreground">
                Dosya Sistemi Simülatörü
              </p>
            </div>
          </div>

          {firstUser && (
            <Alert className="mb-5">
              <ShieldCheck />
              <AlertTitle>Sistemde henüz kullanıcı yok</AlertTitle>
              <AlertDescription>
                İlk kayıt olan hesap <b>uid 0 (root)</b> olur ve tüm izin
                kontrollerini atlar. Sonraki hesaplar normal kullanıcı olarak
                açılır.
              </AlertDescription>
            </Alert>
          )}

          <Tabs value={tab} onValueChange={(v) => setTab(String(v))}>
            <TabsList className="w-full">
              <TabsTrigger value="login">Giriş yap</TabsTrigger>
              <TabsTrigger value="register">Kayıt ol</TabsTrigger>
            </TabsList>

            {/* -------- Giriş -------- */}
            <TabsContent value="login" className="pt-4">
              <form onSubmit={doLogin} className="grid gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="lu">Kullanıcı adı</Label>
                  <div className="relative">
                    <UserIcon className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      id="lu"
                      value={lu}
                      onChange={(e) => setLu(e.target.value)}
                      placeholder="zeynep"
                      autoComplete="username"
                      className="mono pl-9"
                      required
                    />
                  </div>
                </div>

                <div className="grid gap-2">
                  <Label htmlFor="lp">Parola</Label>
                  <div className="relative">
                    <Lock className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      id="lp"
                      type={showPw ? "text" : "password"}
                      value={lp}
                      onChange={(e) => setLp(e.target.value)}
                      autoComplete="current-password"
                      className="pr-10 pl-9"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPw((v) => !v)}
                      className="absolute top-1/2 right-3 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      aria-label={showPw ? "Parolayı gizle" : "Parolayı göster"}
                    >
                      {showPw ? (
                        <EyeOff className="size-4" />
                      ) : (
                        <Eye className="size-4" />
                      )}
                    </button>
                  </div>
                </div>

                <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
                  <Checkbox
                    checked={remember}
                    onCheckedChange={(v) => setRemember(Boolean(v))}
                  />
                  Beni hatırla (30 gün)
                </label>

                {loginErr && (
                  <Alert variant="destructive">
                    <AlertDescription>{loginErr}</AlertDescription>
                  </Alert>
                )}

                <Button type="submit" disabled={authBusy} className="w-full">
                  {authBusy && <Loader2 className="animate-spin" />}
                  Giriş yap
                </Button>

                <div className="relative py-1 text-center">
                  <span className="bg-background px-2 text-xs text-muted-foreground">
                    veya
                  </span>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  onClick={() => {
                    void loginGuest();
                    toast.info("Misafir oturumu", {
                      description:
                        "uid 65534 — çoğu dizinde yalnızca okuma izniniz var. İzin reddi (EACCES) davranışını denemek için ideal.",
                    });
                  }}
                >
                  <Users /> Misafir olarak dene
                </Button>

                <p className="text-center text-xs text-muted-foreground">
                  Parolalar PBKDF2-SHA256 (100.000 tur) + rastgele tuz ile
                  saklanır. Düz metin hiçbir yerde tutulmaz.
                </p>
              </form>
            </TabsContent>

            {/* -------- Kayıt -------- */}
            <TabsContent value="register" className="pt-4">
              <form onSubmit={doRegister} className="grid gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="ru">Kullanıcı adı</Label>
                  <div className="relative">
                    <UserIcon className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      id="ru"
                      value={ru}
                      onChange={(e) => setRu(e.target.value.toLowerCase())}
                      placeholder="zeynep"
                      className="mono pl-9"
                      required
                    />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    UNIX kuralı: 3–16 karakter, küçük harf/alt çizgi ile başlar,
                    yalnızca <code className="mono">a-z 0-9 _ -</code>
                  </p>
                </div>

                <div className="grid gap-2">
                  <Label htmlFor="re">E-posta</Label>
                  <div className="relative">
                    <Mail className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      id="re"
                      type="email"
                      value={re}
                      onChange={(e) => setRe(e.target.value)}
                      placeholder="ornek@okul.edu.tr"
                      className="pl-9"
                      required
                    />
                  </div>
                </div>

                <div className="grid gap-2">
                  <Label htmlFor="rg">Birincil grup</Label>
                  <select
                    id="rg"
                    value={rg}
                    onChange={(e) => setRg(e.target.value)}
                    className="h-9 rounded-md border bg-transparent px-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  >
                    {GROUPS.map((g) => (
                      <option key={g.name} value={g.name} className="bg-background">
                        {g.label}
                      </option>
                    ))}
                  </select>
                  <p className="text-xs text-muted-foreground">
                    Ayrıca kendi adınızda bir birincil grup açılır (Debian
                    geleneği) — grup izinlerini denemek için kullanışlıdır.
                  </p>
                </div>

                <div className="grid gap-2">
                  <Label htmlFor="rp">Parola</Label>
                  <Input
                    id="rp"
                    type="password"
                    value={rp}
                    onChange={(e) => setRp(e.target.value)}
                    required
                  />
                  {rp.length > 0 && (
                    <div className="grid gap-1.5">
                      <div className="flex gap-1">
                        {[0, 1, 2, 3].map((i) => (
                          <div
                            key={i}
                            className={cn(
                              "h-1 flex-1 rounded-full bg-muted transition-colors",
                              strength.score > i &&
                                (strength.score <= 1
                                  ? "bg-destructive"
                                  : strength.score === 2
                                    ? "bg-amber-500"
                                    : "bg-emerald-500"),
                            )}
                          />
                        ))}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {strength.label}
                        {strength.hints.length > 0 &&
                          ` — eksik: ${strength.hints.join(", ")}`}
                      </p>
                    </div>
                  )}
                </div>

                <div className="grid gap-2">
                  <Label htmlFor="rp2">Parola (tekrar)</Label>
                  <Input
                    id="rp2"
                    type="password"
                    value={rp2}
                    onChange={(e) => setRp2(e.target.value)}
                    required
                  />
                </div>

                {regErr && (
                  <Alert variant="destructive">
                    <AlertDescription>{regErr}</AlertDescription>
                  </Alert>
                )}

                <Button type="submit" disabled={authBusy} className="w-full">
                  {authBusy && <Loader2 className="animate-spin" />}
                  Hesap oluştur
                </Button>

                <p className="text-xs text-muted-foreground">
                  Kayıt sırasında <code className="mono">/home/{ru || "kullanıcı"}</code>{" "}
                  dizini gerçekten oluşturulur (mkdir → chown → chmod 0700) ve bu
                  adımlar işlem günlüğüne yazılır.
                </p>
              </form>
            </TabsContent>
          </Tabs>
        </div>
      </div>
    </div>
  );
}
