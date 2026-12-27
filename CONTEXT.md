# Sinal

A tool for an organization's staff to send WhatsApp notices from a spreadsheet of people who expect them, with a preview before sending and delivery confirmation after. Code terms are in English. Each term below has exactly one UI word (pt-BR), and the UI never uses any other word for the same thing.

## Language

### Sending

**Campaign**:
One send of a Template to every row of a Contact List, moving through DRAFT → PENDING → RUNNING → PAUSED/COMPLETED/CANCELLED/FAILED.
_UI_: Envio
_Avoid_: blast, broadcast, disparo, convocação, campanha (in the UI)

**Message**:
A single send to one Recipient within a Campaign, tracked PENDING → QUEUED → SENT → DELIVERED → READ (or FAILED).
_UI_: Mensagem; statuses Na fila / Enviada / Entregue / Lida / Não entregue
_Avoid_: calling READ "confirmed": Lida depends on the Recipient's privacy settings, and Entregue is the success signal

**Recipient**:
The person one Message goes to, identified by a validated phone number from one row of the Contact List.
_UI_: Destinatário
_Avoid_: contact, lead, cliente, aluno (the app can't know who they are to the organization)

**Contact List**:
The rows of Recipients an Operator provides for one Campaign: an uploaded spreadsheet, or free-form text given to the Assistant, which the Assistant turns into a table and always shows the Operator exactly as it read it. The Operator's corrections to that table always win. Each row is a Recipient, and its columns fill the Template's Variables. It is never kept for reuse by another Campaign.
_UI_: Planilha
_Avoid_: mailing, base, lista de transmissão

**Sending Cap**:
A configurable, server-enforced limit on how many Recipients a Campaign, or a day of sending, may reach. Checked whenever a Campaign starts or resumes, against Messages actually sent today. The daily limit never exceeds the Messaging Provider's own daily maximum, or the Warm-up's while one is running. A Campaign larger than what is left today sends what fits and pauses until the Operator resumes it, unless the Operator overrides the limit.
_UI_: Limite de envio
_Avoid_: rate limit (that is Pacing)

**Limit Override**:
An Operator's explicit consent, for one Campaign on one day, to send past the daily limit, the Warm-up and the Messaging Provider's maximum. It never passes the hard ceiling, and the Campaign keeps a record of it.
_UI_: "Estou ciente das consequências dessa ação"; Enviado acima do limite
_Avoid_: liberar limite, desbloquear

**Pacing**:
The deliberate, randomized wait between two Messages from the same Sender Number, set by the Messaging Provider and shared by every Campaign sending from that number at once.
_UI_: intervalo entre mensagens
_Avoid_: delay, throttle, rate limit

### Templates

**Template**:
Fixed message text with named Variables, the only thing a Campaign can send. Free text is never sent.
A Template may carry one optional fixed image (JPEG or PNG, up to 5 MB, like Meta's image header). It belongs to the Template, never to a Campaign, and its bytes are stored in Postgres. A Campaign sending such a Template delivers the image with the rendered body as its caption; the opt-out confirmation never carries an image. An image send retries like a text send: the app picks the message ID, so a retry can't deliver twice.
An Operator can edit a Template (name, Topic, body, Variables, image) except while a Campaign using it is unfinished (DRAFT, PENDING, RUNNING, PAUSED), since a send reads the image as it goes. Excluding a Template no Campaign used deletes it; one a Campaign used is archived instead: hidden from the list and from new Campaigns, kept for that Campaign's history, its name free for a new Template.
_UI_: Modelo de mensagem; Editar / Excluir
_Avoid_: mensagem aprovada, texto livre, script

**Variable**:
A named blank in a Template (lowercase_underscore), filled per Recipient from a Contact List column, or once for the whole Campaign by a Shared Value. Each Variable has an example value.
Written `{{campo}}` in the body and kept in order of first appearance; names use only lowercase letters, digits and underscores.
_UI_: Campo
_Avoid_: placeholder, tag, parâmetro

**Shared Value**:
One value that fills a Variable for every Recipient of a Campaign (a date, a time, a place), instead of a Contact List column. It belongs to the Campaign, never to the Template, so "Reunião de pais em {{data}} às {{horario}}" stays one reusable Template instead of carrying one notice's facts in its fixed text, and each Campaign says the date once. A Variable takes either a column or a Shared Value, never both.
_UI_: Mesmo valor para todos
_Avoid_: valor fixo, valor padrão (a Template has no defaults), constante

**Template Category**:
The Messaging Provider's classification of a Template, which decides its cost and consent rules. Only Utility exists today; Marketing is future work.
_UI_: Aviso (for Utility)
_Avoid_: tipo

**Template Topic**:
What a Template is about (Cadastro, Agenda e horários, Eventos, Financeiro, Documentos, Avisos gerais), chosen by the Operator to group Templates. Unrelated to the Template Category, which belongs to the Messaging Provider.
_UI_: Assunto
_Avoid_: categoria (that is the Template Category), tag

**Template Approval**:
Whether a Template may be sent: PENDING, APPROVED or REJECTED. Under the `external` approval mode (Meta) the provider decides; under `simulated` (Evolution) the app approves it immediately and sets `approvalSimulated`.
_UI_: Em análise / Aprovado / Recusado; "Aprovado (teste)" when simulated

### Number and provider

**Sender Number**:
The organization's own WhatsApp number that every Campaign sends from. It is paired once and stays paired.
_UI_: Número de envio; Conectado / Desconectado
_Avoid_: instance, session, connection, chip

**Messaging Provider**:
The external WhatsApp API that delivers Messages (Evolution Go, Meta Cloud API), chosen per installation. Its name never appears in the UI; Operators see its Connection Type.
_Avoid_: gateway, backend

**Connection Type**:
What kind of link to WhatsApp the Sender Number uses, told to Operators in plain words with what it implies: how slowly it sends, how much per day, whether notices can carry buttons. Evolution Go is a WhatsApp Web link; Meta is the official API.
_UI_: Tipo de conexão; WhatsApp Web (aparelho conectado) / API oficial do WhatsApp
_Avoid_: provedor, API, Evolution (in the UI)

**Warm-up**:
A period, switched on when a Sender Number is paired and has little real conversation history, during which its daily maximum starts low and rises day by day. It belongs to the phone number, not the pairing: re-pairing the same phone keeps its progress, and pairing a different phone asks again.
_UI_: Número em aquecimento
_Avoid_: aquecimento de chip, maturação

**MessageSender**:
The provider-neutral seam the campaign executor sends through. It sends one Message to one Recipient and declares the Messaging Provider's capabilities: Pacing, daily maximum, Warm-up schedule, typing indicator, Save Request and quick-reply button support, and approval mode.

### Assistant

**Assistant**:
A chat on Início that prepares a Campaign from the Operator's own words. It offers a Template with its Shared Values, proposes a new Template when none fits, and reads a Contact List from an upload or pasted text. It then opens Novo envio prefilled. It never sends: Confira is the only way to send, and a proposed Template is saved only when the Operator accepts it, and then goes through Template Approval like any other. The conversation is not stored. Optional per installation; without a qualifying provider it is not shown.
_UI_: Assistente
_Avoid_: IA, robô, bot, chatbot, copiloto

### People and consent

**Operator**:
A staff member who uses the app to send Campaigns.
_Avoid_: user, admin, atendente

**Known Recipient**:
A Recipient whose phone has written to the Sender Number at least once (an opt-out does not count). It belongs to the phone, not the pairing. A Recipient who never wrote is cold: cold Recipients are what gets a number banned. A cold Recipient who has already received 3 or more notices from the number is left out of a new Campaign by default at Confira; the Operator can include them anyway.
_UI_ (left out): Fora do envio: nunca respondeu
_UI_: Já conversou com a organização
_Avoid_: contato salvo (the app can't know who saved the number)

**Save Request**:
A gentle line appended to a notice for a cold Recipient, asking them to save the Sender Number and reply once. Only on a WhatsApp Web Connection Type, since the official API sends Template text unchanged.
_UI_: pedido para salvar o número

**Blocklist**:
Phone numbers that must never receive a Message, whatever a Campaign requests.
_UI_: Não enviar para
_Avoid_: blacklist

**Opt-out**:
A Recipient's request to stop receiving Messages, made by tapping the opt-out button or replying with a stop word. It adds the number to the Blocklist automatically. Notices currently carry neither the button nor a line about it; a stop-word reply still opts the Recipient out.
_UI_: Pediu para não receber
_Avoid_: unsubscribe, descadastro
