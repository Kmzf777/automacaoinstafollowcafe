-- ============================================
-- SCHEMA SQL PARA SUPABASE
-- Execute este script no SQL Editor do Supabase
-- ============================================

-- Enum para controlar o ciclo de vida do Lead
CREATE TYPE lead_status AS ENUM (
    'PENDING',           -- Seguiu, estamos observando
    'QUALIFIED',         -- Interagiu! Pronto para agendar
    'SCHEDULED',         -- Data de envio definida
    'SENT',              -- Sucesso
    'EXPIRED',           -- Passou 30 dias sem interagir (Descarte)
    'ERROR'              -- Falha no envio
);

-- Tabela principal de leads
CREATE TABLE leads (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    instagram_pk BIGINT NOT NULL UNIQUE,  -- ID numérico do IG
    username TEXT NOT NULL,
    full_name TEXT,
    bio_text TEXT,
    profile_pic_url TEXT,

    -- Timestamps Críticos
    followed_at TIMESTAMPTZ DEFAULT NOW(),
    interaction_detected_at TIMESTAMPTZ,
    scheduled_to_send_at TIMESTAMPTZ,     -- O "tiro" do sniper
    sent_at TIMESTAMPTZ,

    -- Controle de Estado
    status lead_status DEFAULT 'PENDING',
    interaction_type TEXT,                 -- 'like', 'comment', 'story_view'
    interaction_media_id TEXT,             -- ID da mídia que foi curtida/comentada

    -- Metadados da IA
    detected_city TEXT,
    generated_message TEXT,

    -- Controle de Erros
    error_message TEXT,
    retry_count INT DEFAULT 0,

    -- Timestamps de auditoria
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Índices para performance dos Workers
CREATE INDEX idx_leads_status ON leads(status);
CREATE INDEX idx_leads_schedule ON leads(scheduled_to_send_at) WHERE status = 'SCHEDULED';
CREATE INDEX idx_leads_pending ON leads(followed_at) WHERE status = 'PENDING';
CREATE INDEX idx_leads_instagram_pk ON leads(instagram_pk);

-- Função para atualizar updated_at automaticamente
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ language 'plpgsql';

-- Trigger para updated_at
CREATE TRIGGER update_leads_updated_at
    BEFORE UPDATE ON leads
    FOR EACH ROW
    EXECUTE FUNCTION update_updated_at_column();

-- Tabela de logs de atividade (opcional, para debug)
CREATE TABLE activity_logs (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    action TEXT NOT NULL,
    lead_id UUID REFERENCES leads(id),
    details JSONB,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Tabela de métricas diárias
CREATE TABLE daily_metrics (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    date DATE NOT NULL UNIQUE,
    new_followers INT DEFAULT 0,
    interactions_detected INT DEFAULT 0,
    dms_sent INT DEFAULT 0,
    dms_failed INT DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- View para dashboard rápido
CREATE VIEW lead_summary AS
SELECT
    status,
    COUNT(*) as total,
    COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '24 hours') as last_24h,
    COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '7 days') as last_7d
FROM leads
GROUP BY status;

-- RLS (Row Level Security) - Opcional mas recomendado
-- ALTER TABLE leads ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE activity_logs ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE daily_metrics ENABLE ROW LEVEL SECURITY;
