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
const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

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
      const credentials = JSON.parse(await fs.readFile(CREDENTIALS_PATH));
      const { client_secret, client_id, redirect_uris } = credentials.web || credentials.installed;
      
      this.auth = new google.auth.OAuth2(client_id, client_secret, redirect_uris[0]);
      
      // Check if we have previously stored a token
      try {
        const token = await fs.readFile(TOKEN_PATH);
        this.auth.setCredentials(JSON.parse(token));
        this.calendar = google.calendar({ version: 'v3', auth: this.auth });
        console.log('Google Calendar API initialized successfully');
      } catch (error) {
        console.log('No valid token found. Please authorize the application.');
        console.log('Authorization URL:', this.getAuthUrl());
      }
    } catch (error) {
      console.error('Error loading client secret file:', error);
    }
  }

  getAuthUrl() {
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
      console.error('Error retrieving access token:', error);
      return false;
    }
  }

  async processVoiceInput(input) {
    try {
      // Use OpenAI to extract event information
      const completion = await openai.chat.completions.create({
        model: "gpt-3.5-turbo",
        messages: [
          {
            role: "system",
            content: `You are a calendar assistant. Extract event information from user input and return a JSON object with:
            - title: event title
            - description: event description (optional)
            - startDateTime: ISO datetime string
            - endDateTime: ISO datetime string
            - attendees: array of email addresses (optional)
            
            If the input is not about creating an event, respond with {"type": "conversation", "message": "your response"}.
            If it's about creating an event, respond with {"type": "event", "event": {...event details...}}.
            
            Current date and time: ${new Date().toISOString()}
            
            Examples of good responses:
            {"type": "event", "event": {"title": "Meeting with John", "startDateTime": "2024-01-15T15:00:00Z", "endDateTime": "2024-01-15T16:00:00Z"}}
            {"type": "conversation", "message": "I can help you schedule events. Just tell me what you'd like to schedule!"}`
          },
          {
            role: "user",
            content: input
          }
        ],
        temperature: 0.3
      });

      const response = JSON.parse(completion.choices[0].message.content);
      return response;
    } catch (error) {
      console.error('Error processing with OpenAI:', error);
      return {
        type: "conversation",
        message: "I'm sorry, I had trouble understanding that. Could you please try again?"
      };
    }
  }

  async createCalendarEvent(eventData) {
    if (!this.calendar) {
      throw new Error('Google Calendar not initialized. Please authorize first.');
    }

    const event = {
      summary: eventData.title,
      description: eventData.description || '',
      start: {
        dateTime: eventData.startDateTime,
        timeZone: 'America/New_York', // You can make this configurable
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

    try {
      const response = await this.calendar.events.insert({
        calendarId: 'primary',
        resource: event,
      });
      
      return {
        success: true,
        event: response.data,
        message: `Event "${eventData.title}" created successfully for ${new Date(eventData.startDateTime).toLocaleString()}`
      };
    } catch (error) {
      console.error('Error creating calendar event:', error);
      return {
        success: false,
        message: 'Failed to create calendar event. Please try again.'
      };
    }
  }
}

// Initialize the voice calendar agent
const voiceAgent = new VoiceCalendarAgent();

// WebSocket server for real-time communication
const wss = new WebSocket.Server({ port: 8081 });

wss.on('connection', (ws) => {
  console.log('Client connected');

  ws.on('message', async (message) => {
    try {
      const data = JSON.parse(message);
      
      if (data.type === 'voice_input') {
        console.log('Received voice input:', data.message);
        
        // Process the voice input with LLM
        const processedResponse = await voiceAgent.processVoiceInput(data.message);
        
        if (processedResponse.type === 'event') {
          // Create calendar event
          const eventResult = await voiceAgent.createCalendarEvent(processedResponse.event);
          
          ws.send(JSON.stringify({
            type: 'event_created',
            message: eventResult.message,
            success: eventResult.success,
            event: eventResult.event
          }));
        } else {
          // Send conversation response
          ws.send(JSON.stringify({
            type: 'response',
            message: processedResponse.message
          }));
        }
      }
    } catch (error) {
      console.error('Error processing message:', error);
      ws.send(JSON.stringify({
        type: 'error',
        message: 'Sorry, I encountered an error processing your request.'
      }));
    }
  });

  ws.on('close', () => {
    console.log('Client disconnected');
  });

  // Send welcome message
  ws.send(JSON.stringify({
    type: 'response',
    message: 'Hello! I\'m your voice calendar assistant. I can help you create calendar events. Just tell me what you\'d like to schedule!'
  }));
});

// REST API endpoints
app.get('/auth', (req, res) => {
  const authUrl = voiceAgent.getAuthUrl();
  res.json({ authUrl });
});

app.post('/auth/callback', async (req, res) => {
  const { code } = req.body;
  const success = await voiceAgent.setAuthCode(code);
  res.json({ success });
});

app.get('/health', (req, res) => {
  res.json({ 
    status: 'ok', 
    timestamp: new Date().toISOString(),
    calendar_initialized: !!voiceAgent.calendar
  });
});

// Start the servers
app.listen(port, () => {
  console.log(`HTTP server running on port ${port}`);
});

console.log('WebSocket server running on port 8081');
console.log('Voice Calendar Agent Backend Started');

// Export for testing
module.exports = { VoiceCalendarAgent };