CREATE OR REPLACE FUNCTION notify_user(
    p_user_id uuid,
    p_type text,
    p_title text,
    p_body text,
    p_ref_type text,
    p_ref_id uuid
) RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
    v_type text;
BEGIN
    v_type := CASE
        WHEN p_type IN (
            'new_offer',
            'order_update',
            'delivery_progress',
            'price_alert',
            'group_deal',
            'dispute',
            'system'
        ) THEN p_type
        WHEN p_type = 'bid_update' THEN 'order_update'
        ELSE 'system'
    END;

    INSERT INTO notifications (
        user_id,
        type,
        channel,
        title,
        body,
        ref_type,
        ref_id,
        status,
        sent_at
    )
    VALUES (
        p_user_id,
        v_type,
        'in_app',
        p_title,
        p_body,
        p_ref_type,
        p_ref_id,
        'sent',
        clock_timestamp()
    );
END;
$$;