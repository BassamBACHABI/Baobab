import { useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { BrandLoader } from "@/components/common/BrandLoader";

export default function SocialReturn() {
  const [params] = useSearchParams();
  const done = useRef(false);

  useEffect(() => {
    if (done.current) return;
    done.current = true;
    const token = params.get("token");
    const dest = params.get("dest") || "/client";
    if (!token) {
      window.location.replace("/login?error=social_login");
      return;
    }
    localStorage.setItem("baobab_token", token);
    window.location.replace(dest);
  }, [params]);

  return <BrandLoader label="Connexion sécurisée en cours…" />;
}
