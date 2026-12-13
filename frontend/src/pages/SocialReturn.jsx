import { useEffect, useRef } from "react";
import { BrandLoader } from "@/components/common/BrandLoader";

export default function SocialReturn() {
  const done = useRef(false);

  useEffect(() => {
    if (done.current) return;
    done.current = true;
    const params = new URLSearchParams(window.location.hash.slice(1));
    const token = params.get("token");
    // Seules les pages internes de l'espace client ou de l'admin sont acceptées :
    // un lien piégé (#dest=https://faux-site…) ne doit jamais faire sortir de l'app.
    const requested = params.get("dest") || "";
    const dest = /^\/(client|admin)(\/[\w\-/]*)?$/.test(requested) ? requested : "/client";
    if (!token) {
      window.location.replace("/login?error=social_login");
      return;
    }
    localStorage.setItem("baobab_token", token);
    window.location.replace(dest);
  }, []);

  return <BrandLoader label="Connexion sécurisée en cours…" />;
}
