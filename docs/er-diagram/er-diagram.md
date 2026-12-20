# RentPlus SQLite ER Diagram

```mermaid
erDiagram
  users ||--o| owner_profiles : has
  users ||--o| tenant_profiles : has
  users ||--o{ properties : owns
  users ||--o{ identity_verifications : submits
  users ||--o{ consents : records
  properties ||--o{ property_images : has
  properties ||--o{ property_documents : stores
  properties ||--o{ ownership_verifications : verified_by
  properties ||--o{ duplicate_detection_results : screened_by
  properties ||--o{ rent_estimates : priced_by
  properties ||--|| trust_scores : scored_by
  properties ||--o{ trust_score_history : logs
  properties ||--o{ availability_checks : checked_by
  properties ||--|| qr_codes : generates
  properties ||--o{ enquiries : receives
  properties ||--o{ shortlists : saved_in
  properties ||--o{ property_reports : reported_in
  properties ||--o{ property_ratings : rated_by
  properties ||--o{ property_comments : commented_on
  properties ||--o{ chat_threads : discussed_in
  chat_threads ||--o{ chat_messages : contains
  properties ||--o{ tour_bookings : scheduled_for
  users ||--o{ copilot_messages : asks
  users ||--o{ notifications : receives
  users ||--o{ audit_logs : triggers
```
