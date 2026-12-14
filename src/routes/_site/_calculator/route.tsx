import { createFileRoute, getRouteApi } from '@tanstack/react-router'
import { CalculatorLayout } from './-components/calculator-layout'

const siteRoute = getRouteApi('/_site')

export const Route = createFileRoute('/_site/_calculator')({
  component: CalculatorRoute,
})

function CalculatorRoute() {
  const catalog = siteRoute.useLoaderData()
  return (
    <CalculatorLayout
      catalog={catalog}
      title={catalog.pageTitle}
      description={catalog.pageDescription}
    />
  )
}
