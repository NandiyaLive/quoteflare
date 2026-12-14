import { Outlet, createFileRoute } from '@tanstack/react-router'
import Footer from '@/components/common/footer'
import Header from '@/components/common/header'
import { getCalculatorCatalog } from '#/server/calculator-actions'

// Every page under this layout is a calculator step. The layout loads the
// public catalogue once, from the cache, and the header reads its branding
// from the same copy, so a visit costs one D1 query when the cache is warm.
export const Route = createFileRoute('/_site')({
  loader: () => getCalculatorCatalog(),
  head: ({ loaderData }) => ({
    meta: [{ name: 'description', content: loaderData?.pageDescription }],
  }),
  component: SiteLayout,
})

function SiteLayout() {
  const { businessName, logoKey } = Route.useLoaderData()
  const name = businessName.trim()
  return (
    <div className="flex min-h-screen flex-col">
      <Header branding={{ name, logoKey }} />
      <main className="flex-1 py-8 sm:py-12">
        <Outlet />
      </main>
      <Footer businessName={name} />
    </div>
  )
}
