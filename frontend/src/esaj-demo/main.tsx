import React from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { EsajDemoApp } from './EsajDemoApp'
import '../style.css'
import '../esaj.css'
import './esaj-demo.css'

const client = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } })

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={client}>
      <EsajDemoApp />
    </QueryClientProvider>
  </React.StrictMode>,
)
