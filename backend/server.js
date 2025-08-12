const express = require('express');
const WebSocket = require('ws');
const { google } = require('googleapis');
const OpenAI = require('openai');
const cors = require('cors');
const fs = require('fs').promises;
const path = require('path');
require('dotenv').config();

const app = express();
const port = process.env.PORT || 8080;

// Middleware
app.use(cors());
app.use(express.json());

// Initialize OpenAI
let openai = null;
try {
  if (process.env.OPENAI_API_KEY) {
    openai = new OpenAI({
      apiKey: process.env.OPENAI_API_KEY
    });
    console.log('OpenAI initialized successfully');
  } else {
    console.error('OPENAI_API_KEY not found in environment variables');
  }
} catch (error) {
  console.error('Failed to initialize OpenAI:', error.message);
}

// Google Calendar setup
const SCOPES = ['https://www.googleapis.com/auth/calendar'];
const TOKEN_PATH = 'token.json';
const CREDENTIALS_PATH = 'credentials.json';

class VoiceCalendarAgent {
  constructor() {
    this.auth = null;
    this.calendar = null;
    this.initializeGoogleAuth();
  }

  async initializeGoogleAuth() {
    try {
      console.log('Initializing Google Auth...');
      const credentials = JSON.parse(await fs.readFile(CREDENTIALS_PATH));
      const { client_secret, client_id, redirect_uris } = credentials.web || credentials.installed;
      
      this.auth = new google.auth.OAuth2(client_id, client_secret, redirect_uris[0]);
      
      try {
        const token = await fs.readFile(TOKEN_PATH);
        this.auth.setCredentials(JSON.parse(token));
        this.calendar = google.calendar({ version: 'v3', auth: this.auth });
        console.log('Google Calendar API initialized successfully');
        
        try {
          await this.calendar.calendarList.list();
          console.log('Calendar connection test successful');
        } catch (testError) {
          console.error('Calendar connection test failed:', testError.message);
        }
      } catch (error) {
        console.log('No valid token found. Please authorize the application.');
        console.log('Authorization URL:', this.getAuthUrl());
      }
    } catch (error) {
      console.error('Error loading client secret file:', error.message);
      console.log('Make sure credentials.json exists in the project root');
    }
  }

  getAuthUrl() {
    if (!this.auth) return null;
    return this.auth.generateAuthUrl({
      access_type: 'offline',
      scope: SCOPES,
    });
  }

  async setAuthCode(code) {
    try {
      const { tokens } = await this.auth.getToken(code);
      this.auth.setCredentials(tokens);
      await fs.writeFile(TOKEN_PATH, JSON.stringify(tokens));
      this.calendar = google.calendar({ version: 'v3', auth: this.auth });
      console.log('Token stored successfully');
      return true;
    } catch (error) {
      console.error('Error retrieving access token:', error.message);
      return false;
    }
  }

  async processVoiceInput(input) {
    console.log('Processing voice input:', input);
    
    if (!openai) {
      console.error('OpenAI not initialized');
      return {
        type: "conversation",
        message: "OpenAI service is not available. Please check the API key configuration."
      };
    }

    try {
      const currentDateTime = new Date().toISOString();
      const systemPrompt = `You are a calendar assistant. Extract event information from user input and return a JSON object.

IMPORTANT: Always return valid JSON only, no other text or formatting.

For event creation requests, return:
{
  "type": "event",
  "event": {
    "title": "event title",
    "description": "optional description",
    "startDateTime": "ISO datetime string",
    "endDateTime": "ISO datetime string",
    "attendees": ["email@example.com"]
  }
}

For non-event conversations, return:
{
  "type": "conversation", 
  "message": "your response"
}

Current date and time: ${currentDateTime}

Rules:
- If no specific time is mentioned, default to next available business hour (9 AM - 5 PM)
- If no date is mentioned, assume tomorrow
- Default meeting duration is 1 hour
- Use ISO 8601 format for dates (YYYY-MM-DDTHH:mm:ss.sssZ)
- Always include both start and end times

Examples:
Input: "Schedule a meeting with John tomorrow at 3 PM"
Output: {"type": "event", "event": {"title": "Meeting with John", "startDateTime": "2024-12-15T15:00:00.000Z", "endDateTime": "2024-12-15T16:00:00.000Z"}}

Input: "What's the weather like?"
Output: {"type": "conversation", "message": "I'm a calendar assistant and can't check weather, but I can help you schedule events!"}`;

      console.log('Sending request to OpenAI...');
      
      const completion = await openai.chat.completions.create({
        model: "gpt-3.5-turbo",
        messages: [
          {
            role: "system",
            content: systemPrompt
          },
          {
            role: "user",
            content: input
          }
        ],
        temperature: 0.1,
        max_tokens: 500
      });

      const responseContent = completion.choices[0].message.content.trim();
      console.log('OpenAI raw response:', responseContent);

      let response;
      try {
        response = JSON.parse(responseContent);
        console.log('Successfully parsed OpenAI response:', response);
      } catch (parseError) {
        console.error('Failed to parse OpenAI JSON response:', parseError.message);
        console.error('Raw response was:', responseContent);
        
        const jsonMatch = responseContent.match(/\{.*\}/s);
        if (jsonMatch) {
          try {
            response = JSON.parse(jsonMatch[0]);
            console.log('Extracted JSON from response:', response);
          } catch (extractError) {
            console.error('Failed to extract JSON:', extractError.message);
            throw new Error('Invalid JSON response from OpenAI');
          }
        } else {
          throw new Error('No JSON found in OpenAI response');
        }
      }

      if (!response.type) {
        throw new Error('Response missing type field');
      }

      if (response.type === 'event') {
        if (!response.event || !response.event.title || !response.event.startDateTime || !response.event.endDateTime) {
          throw new Error('Event response missing required fields');
        }
        console.log('Valid event response:', response.event);
      }

      return response;

    } catch (error) {
      console.error('Error processing with OpenAI:', error.message);
      console.error('Stack trace:', error.stack);
      
      return {
        type: "conversation",
        message: `I'm having trouble processing that request. Error: ${error.message}. Please try rephrasing your request.`
      };
    }
  }

  async createCalendarEvent(eventData) {
    console.log('Creating calendar event:', eventData);
    
    if (!this.calendar) {
      const error = 'Google Calendar not initialized. Please authorize first.';
      console.error(error);
      return {
        success: false,
        message: error
      };
    }

    if (!eventData.title || !eventData.startDateTime || !eventData.endDateTime) {
      const error = 'Missing required event data (title, startDateTime, endDateTime)';
      console.error(error);
      return {
        success: false,
        message: error
      };
    }

    const event = {
      summary: eventData.title,
      description: eventData.description || '',
      start: {
        dateTime: eventData.startDateTime,
        timeZone: 'America/New_York',
      },
      end: {
        dateTime: eventData.endDateTime,
        timeZone: 'America/New_York',
      },
      attendees: eventData.attendees ? eventData.attendees.map(email => ({ email })) : [],
      reminders: {
        useDefault: false,
        overrides: [
          { method: 'email', minutes: 24 * 60 },
          { method: 'popup', minutes: 10 },
        ],
      },
    };

    console.log('Calendar event object:', JSON.stringify(event, null, 2));

    try {
      const response = await this.calendar.events.insert({
        calendarId: 'primary',
        resource: event,
      });
      
      console.log('Calendar event created successfully:', response.data.id);
      
      return {
        success: true,
        event: response.data,
        message: `Event "${eventData.title}" created successfully for ${new Date(eventData.startDateTime).toLocaleString()}`
      };
    } catch (error) {
      console.error('Error creating calendar event:', error.message);
      console.error('Error details:', error);
      
      return {
        success: false,
        message: `Failed to create calendar event: ${error.message}`
      };
    }
  }
}

// Initialize the voice calendar agent
const voiceAgent = new VoiceCalendarAgent();

// WebSocket server for real-time communication
const wss = new WebSocket.Server({ port: 8081 });
console.log('WebSocket server starting on port 8081...');

wss.on('connection', (ws) => {
  console.log('Client connected');

  ws.on('message', async (message) => {
    try {
      console.log('Received message:', message.toString());
      const data = JSON.parse(message);
      
      if (data.type === 'voice_input') {
        console.log('Processing voice input:', data.message);
        
        if (!data.message || data.message.trim().length === 0) {
          ws.send(JSON.stringify({
            type: 'error',
            message: 'Empty voice input received'
          }));
          return;
        }
        
        const processedResponse = await voiceAgent.processVoiceInput(data.message.trim());
        console.log('Processed response:', processedResponse);
        
        if (processedResponse.type === 'event') {
          console.log('Creating calendar event...');
          
          const eventResult = await voiceAgent.createCalendarEvent(processedResponse.event);
          console.log('Event creation result:', eventResult);
          
          ws.send(JSON.stringify({
            type: 'event_created',
            message: eventResult.message,
            success: eventResult.success,
            event: eventResult.success ? eventResult.event : null
          }));
        } else if (processedResponse.type === 'conversation') {
          console.log('Sending conversation response');
          
          ws.send(JSON.stringify({
            type: 'response',
            message: processedResponse.message
          }));
        } else {
          console.error('Unknown response type:', processedResponse.type);
          ws.send(JSON.stringify({
            type: 'error',
            message: 'Invalid response type from AI assistant'
          }));
        }
        
      } else {
        console.log('Unknown message type:', data.type);
        ws.send(JSON.stringify({
          type: 'error',
          message: 'Unknown message type'
        }));
      }
    } catch (error) {
      console.error('Error processing message:', error.message);
      console.error('Stack trace:', error.stack);
      ws.send(JSON.stringify({
        type: 'error',
        message: `Server error: ${error.message}`
      }));
    }
  });

  ws.on('close', () => {
    console.log('Client disconnected');
  });

  ws.on('error', (error) => {
    console.error('WebSocket error:', error.message);
  });

  // Send welcome message only once
  console.log('Sending welcome message to client');
  ws.send(JSON.stringify({
    type: 'welcome',
    message: 'Connected to Voice Calendar Assistant'
  }));
});

// REST API endpoints
app.get('/auth', (req, res) => {
  try {
    const authUrl = voiceAgent.getAuthUrl();
    if (authUrl) {
      res.json({ authUrl });
    } else {
      res.status(500).json({ error: 'Authentication not initialized' });
    }
  } catch (error) {
    console.error('Auth endpoint error:', error.message);
    res.status(500).json({ error: error.message });
  }
});

app.post('/auth/callback', async (req, res) => {
  try {
    const { code } = req.body;
    if (!code) {
      return res.status(400).json({ error: 'Authorization code required' });
    }
    
    const success = await voiceAgent.setAuthCode(code);
    res.json({ success });
  } catch (error) {
    console.error('Auth callback error:', error.message);
    res.status(500).json({ error: error.message });
  }
});

app.get('/health', (req, res) => {
  res.json({ 
    status: 'ok', 
    timestamp: new Date().toISOString(),
    openai_initialized: !!openai,
    calendar_initialized: !!voiceAgent.calendar,
    auth_initialized: !!voiceAgent.auth
  });
});

app.post('/test-process', async (req, res) => {
  try {
    const { message } = req.body;
    if (!message) {
      return res.status(400).json({ error: 'Message required' });
    }
    
    const result = await voiceAgent.processVoiceInput(message);
    res.json(result);
  } catch (error) {
    console.error('Test process error:', error.message);
    res.status(500).json({ error: error.message });
  }
});

app.listen(port, () => {
  console.log(`HTTP server running on port ${port}`);
  console.log(`Health check: http://localhost:${port}/health`);
  console.log(`Test endpoint: http://localhost:${port}/test-process`);
});

console.log('WebSocket server running on port 8081');
console.log('Voice Calendar Agent Backend Started');

setTimeout(() => {
  console.log('\nSystem Status Check:');
  console.log('Express server:', 'Running');
  console.log('WebSocket server:', 'Running');  
  console.log(openai ? 'OpenAI:' : 'OpenAI:', openai ? 'Connected' : 'Not connected');
  console.log(voiceAgent.auth ? 'Google Auth:' : 'Google Auth:', voiceAgent.auth ? 'Initialized' : 'Not initialized');
  console.log(voiceAgent.calendar ? 'Calendar API:' : 'Calendar API:', voiceAgent.calendar ? 'Ready' : 'Needs authorization');
  console.log('\n');
}, 1000);

module.exports = { VoiceCalendarAgent };