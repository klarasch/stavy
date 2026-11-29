// Harness route for the "submit-cta" component page: the primary action of the
// submit flow, in the current version and two options being explored.
// `?variant=a|b` picks an option; no param is the current button.
import { ArrowRight, Send } from "lucide-react"
import { useSearchParams } from "react-router-dom"
import { Button } from "@/ui/button"
import { proto } from "../lib/proto"

export default function SubmitCtaComponent() {
  const [params] = useSearchParams()
  const variant = params.get("variant") ?? "current"
  return (
    <div className="min-h-full bg-muted/40 p-6">
      <div className="max-w-xl bg-background rounded-xl border p-5">
        <div {...proto("SubmitCta", { component: "SubmitCta", variant })} className="inline-flex flex-col gap-1.5">
          {variant === "a" ? (
            <Button size="lg" className="gap-2">
              <Send className="size-4" /> Send for approval
            </Button>
          ) : variant === "b" ? (
            <Button variant="outline" size="lg" className="gap-2 border-primary text-primary">
              Review and send <ArrowRight className="size-4" />
            </Button>
          ) : (
            <Button>Submit expense</Button>
          )}
          {variant === "b" && <span className="text-xs text-muted-foreground">You can still edit before it goes out</span>}
        </div>
      </div>
    </div>
  )
}
