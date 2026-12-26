import { useQueryClient } from "@tanstack/react-query";
import { ScanBarcode } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { api, type Product } from "./api";
import { Dialog, ErrorText } from "./ui";

const FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e"] as const;
interface Detector { detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]> }

/** Lecteur du navigateur s'il existe, sinon un module chargé à la demande (iPhone, Firefox). */
async function createDetector(): Promise<Detector> {
  const native = (window as { BarcodeDetector?: { new(o: object): Detector; getSupportedFormats(): Promise<string[]> } }).BarcodeDetector;
  if (native && (await native.getSupportedFormats().catch((): string[] => [])).includes("ean_13")) return new native({ formats: FORMATS });
  const [{ BarcodeDetector, prepareZXingModule }, wasm] = await Promise.all([import("barcode-detector/ponyfill"), import("zxing-wasm/reader/zxing_reader.wasm?url")]);
  prepareZXingModule({ overrides: { locateFile: () => wasm.default } });
  return new BarcodeDetector({ formats: [...FORMATS] });
}

export function ScanButton() {
  const [open, setOpen] = useState(false);
  if (!navigator.mediaDevices?.getUserMedia) return null;
  return <>
    <button type="button" className="icon-btn" aria-label="Scanner un code-barres" title="Scanner un code-barres" onClick={() => setOpen(true)}><ScanBarcode size={24} /></button>
    {open && <ScanDialog onClose={() => setOpen(false)} />}
  </>;
}

function ScanDialog({ onClose }: { onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const client = useQueryClient();
  const navigate = useNavigate();
  const [unknown, setUnknown] = useState<string | null>(null);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    if (unknown) return;
    let stream: MediaStream | undefined, timer: ReturnType<typeof setTimeout>, stopped = false;
    const found = async (code: string) => {
      const { products } = await client.fetchQuery({ queryKey: ["scan", code], queryFn: () => api<{ products: Product[] }>("/products", { query: { q: code, limit: 1 } }) });
      if (stopped) return;
      if (!products[0]) return setUnknown(code);
      onClose();
      navigate(`/produit/${products[0].id}`);
    };
    (async () => {
      try {
        const [camera, detector] = await Promise.all([
          navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 } } }).then((s) => {
            stream = s;
            if (stopped) s.getTracks().forEach((t) => t.stop());
            return s;
          }), createDetector()]);
        if (stopped || !video.current) return;
        video.current.srcObject = camera;
        await video.current.play();
        const read = async () => {
          if (stopped || !video.current) return;
          const code = (await detector.detect(video.current).catch(() => [])).find((c) => /^\d{8,14}$/.test(c.rawValue))?.rawValue;
          if (stopped) return;
          if (code) return found(code).catch(setError);
          timer = setTimeout(read, 200);
        };
        read();
      } catch (err) {
        if (stopped) return;
        const name = err instanceof DOMException ? err.name : "";
        setError(new Error(name === "NotAllowedError" ? "Autorisez l'appareil photo dans votre navigateur, ou tapez le code dans la recherche."
          : name === "NotFoundError" ? "Aucun appareil photo trouvé. Tapez le code dans la recherche." : "La lecture n'a pas pu démarrer. Tapez le code dans la recherche."));
      }
    })();
    return () => { stopped = true; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, [unknown]);

  return (
    <Dialog title={unknown ? "Produit inconnu" : "Scanner un code-barres"} onClose={onClose}>
      {unknown ? <>
        <p>Le code {unknown} n'est pas encore dans l'application.</p>
        <Link className="btn primary" to={`/produit/nouveau?nom=${unknown}`} onClick={onClose}>Ajouter ce produit</Link>
        <button className="btn" onClick={() => setUnknown(null)}>Scanner un autre code</button>
      </> : error ? <ErrorText error={error} /> : <>
        <div className="scanner"><video ref={video} muted playsInline aria-label="Image de l'appareil photo" /></div>
        <p className="muted">Placez le code-barres dans le cadre. L'image reste sur votre appareil.</p>
      </>}
    </Dialog>
  );
}
